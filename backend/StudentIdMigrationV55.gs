/*
 * RQ AN-NUUR — STUDENT ID MIGRATION v5.5
 *
 * Preview: read-only, no sheet changes.
 * Apply: separate opt-in function; writes IDs only for unambiguous students.
 *
 * Master student rows are Data rows with empty type and non-empty child_name.
 * If a name has multiple master rows, it is marked for manual review rather
 * than guessed (the rows may mean duplicate enrolment or two different children).
 */

function studentIdNormalizeNameV55(value) {
  if (!value) return '';
  var s = String(value).normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  var parts = s ? s.split(' ') : [];
  if (parts[0] === 'm') parts[0] = 'muhammad';
  return parts.join(' ');
}

function studentIdMigrationSheetDataV55(sheetName) {
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) return { sheet: null, headers: [], rows: [], nameIndex: -1, typeIndex: -1, idIndex: -1 };
  var values = sheet.getDataRange().getValues();
  if (!values.length) values = [[]];
  var headers = values[0].map(function (h) { return String(h || '').trim(); });
  return {
    sheet: sheet,
    headers: headers,
    rows: values.length > 1 ? values.slice(1) : [],
    nameIndex: headers.indexOf('child_name'),
    typeIndex: headers.indexOf('type'),
    idIndex: headers.indexOf('student_id')
  };
}

function studentIdMigrationCollectV55() {
  var sheetNames = ['Data', 'KeuanganSantri', 'FotoSantri', 'Pencapaian'];
  var data = {};
  sheetNames.forEach(function (name) { data[name] = studentIdMigrationSheetDataV55(name); });

  var groups = Object.create(null);
  var unmatched = Object.create(null);
  var master = data.Data;
  master.rows.forEach(function (row, index) {
    if (master.typeIndex > -1 && String(row[master.typeIndex] || '').trim() !== '') return;
    var name = master.nameIndex > -1 ? String(row[master.nameIndex] || '').trim() : '';
    var key = studentIdNormalizeNameV55(name);
    if (!key) return;
    if (!groups[key]) groups[key] = { key: key, name: name, masterRows: [], rowRefs: [], existingIds: [] };
    groups[key].masterRows.push({
      rowNumber: index + 2,
      name: name,
      unit: master.headers.indexOf('unit') > -1 ? row[master.headers.indexOf('unit')] : '',
      kelas: master.headers.indexOf('kelas') > -1 ? row[master.headers.indexOf('kelas')] : ''
    });
  });

  sheetNames.forEach(function (sheetName) {
    var info = data[sheetName];
    info.rows.forEach(function (row, index) {
      var name = info.nameIndex > -1 ? String(row[info.nameIndex] || '').trim() : '';
      var key = studentIdNormalizeNameV55(name);
      if (!key) return;
      var id = info.idIndex > -1 ? String(row[info.idIndex] || '').trim() : '';
      if (groups[key]) {
        groups[key].rowRefs.push({ sheet: sheetName, rowNumber: index + 2, name: name, existingId: id });
        if (id && groups[key].existingIds.indexOf(id) === -1) groups[key].existingIds.push(id);
      } else {
        if (!unmatched[sheetName]) unmatched[sheetName] = [];
        unmatched[sheetName].push({ rowNumber: index + 2, name: name });
      }
    });
  });

  // An ID must belong to one normalized name only. Shared IDs are conflicts.
  var ownersById = Object.create(null);
  Object.keys(groups).forEach(function (key) {
    groups[key].existingIds.forEach(function (id) {
      if (!ownersById[id]) ownersById[id] = [];
      if (ownersById[id].indexOf(key) === -1) ownersById[id].push(key);
    });
  });
  var sharedIds = Object.create(null);
  Object.keys(ownersById).forEach(function (id) {
    if (ownersById[id].length > 1) sharedIds[id] = true;
  });

  var safe = [];
  var review = [];
  Object.keys(groups).sort().forEach(function (key) {
    var group = groups[key];
    var reason = '';
    if (group.masterRows.length === 0) reason = 'Tidak memiliki baris master santri';
    else if (group.masterRows.length > 1) reason = 'Nama muncul pada lebih dari satu baris master; perlu dipastikan apakah santri yang sama atau berbeda';
    else if (group.existingIds.length > 1) reason = 'Sudah memiliki lebih dari satu student_id yang berbeda';
    else if (group.existingIds.some(function (id) { return !!sharedIds[id]; })) reason = 'student_id yang ada dipakai oleh lebih dari satu nama';
    var summary = {
      name: group.name,
      normalizedName: group.key,
      masterRows: group.masterRows,
      existingStudentId: group.existingIds.length === 1 ? group.existingIds[0] : '',
      linkedRows: group.rowRefs.length,
      linkedBySheet: {
        Data: group.rowRefs.filter(function (r) { return r.sheet === 'Data'; }).length,
        KeuanganSantri: group.rowRefs.filter(function (r) { return r.sheet === 'KeuanganSantri'; }).length,
        FotoSantri: group.rowRefs.filter(function (r) { return r.sheet === 'FotoSantri'; }).length,
        Pencapaian: group.rowRefs.filter(function (r) { return r.sheet === 'Pencapaian'; }).length
      },
      reason: reason
    };
    if (reason) review.push(summary);
    else safe.push(summary);
  });

  return {
    sheets: data,
    safe: safe,
    review: review,
    unmatched: unmatched,
    totals: {
      safeStudents: safe.length,
      reviewStudents: review.length,
      unmatchedRows: Object.keys(unmatched).reduce(function (sum, key) { return sum + unmatched[key].length; }, 0),
      dataRows: data.Data.rows.length,
      keuanganRows: data.KeuanganSantri.rows.length,
      fotoRows: data.FotoSantri.rows.length,
      pencapaianRows: data.Pencapaian.rows.length
    }
  };
}

/**
 * READ ONLY. Jalankan dahulu dan periksa seluruh kelompok 'review'.
 * Fungsi ini tidak menambahkan kolom atau menulis nilai apa pun.
 */
function previewStudentIdMigrationV55() {
  var plan = studentIdMigrationCollectV55();
  return {
    mode: 'PREVIEW_READ_ONLY',
    totals: plan.totals,
    safeStudents: plan.safe,
    needsManualReview: plan.review,
    unmatched: plan.unmatched,
    note: 'Tidak ada perubahan data. Semua nama yang ambigu harus dipetakan secara manual sebelum penerapan ID.'
  };
}

/**
 * WRITE ACTION. Jangan jalankan sebelum pratinjau diperiksa dan backup data dibuat.
 * Frasa konfirmasi yang diwajibkan: APPLY-STUDENT-ID-MIGRATION-V55
 */
function applyStudentIdMigrationV55(confirmation) {
  if (confirmation !== 'APPLY-STUDENT-ID-MIGRATION-V55') {
    throw new Error('Migrasi dibatalkan. Frasa konfirmasi tidak cocok.');
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('Aplikasi sedang memproses data lain. Coba kembali nanti.');
  try {
    var plan = studentIdMigrationCollectV55();
    var eligible = Object.create(null);
    plan.safe.forEach(function (item) { eligible[item.normalizedName] = item.existingStudentId || ('SID_' + Utilities.getUuid().replace(/-/g, '').toUpperCase()); });

    var sheetNames = ['Data', 'KeuanganSantri', 'FotoSantri', 'Pencapaian'];
    var changes = {};
    sheetNames.forEach(function (sheetName) {
      var info = studentIdMigrationSheetDataV55(sheetName);
      if (!info.sheet) {
        changes[sheetName] = { addedColumn: false, updatedRows: 0, skippedRows: 0, error: 'Sheet tidak ditemukan' };
        return;
      }
      var addedColumn = false;
      if (info.idIndex === -1) {
        var lastCol = Math.max(1, info.sheet.getLastColumn());
        info.sheet.getRange(1, lastCol + 1).setValue('student_id');
        addedColumn = true;
        info = studentIdMigrationSheetDataV55(sheetName);
      }
      if (info.nameIndex === -1) {
        changes[sheetName] = { addedColumn: addedColumn, updatedRows: 0, skippedRows: info.rows.length, error: 'Kolom child_name tidak ditemukan' };
        return;
      }

      var updated = 0;
      var skipped = 0;
      if (info.rows.length > 0) {
        var values = info.sheet.getRange(2, info.idIndex + 1, info.rows.length, 1).getValues();
        var names = info.sheet.getRange(2, info.nameIndex + 1, info.rows.length, 1).getValues();
        var changed = false;
        for (var i = 0; i < info.rows.length; i++) {
          var key = studentIdNormalizeNameV55(names[i][0]);
          if (!key || !eligible[key]) continue;
          var oldId = String(values[i][0] || '').trim();
          if (oldId && oldId !== eligible[key]) {
            skipped++;
            continue;
          }
          if (!oldId) {
            values[i][0] = eligible[key];
            updated++;
            changed = true;
          }
        }
        if (changed) info.sheet.getRange(2, info.idIndex + 1, values.length, 1).setValues(values);
      }
      changes[sheetName] = { addedColumn: addedColumn, updatedRows: updated, skippedRows: skipped };
    });

    return {
      sukses: true,
      mode: 'APPLIED_SAFE_MATCHES_ONLY',
      changes: changes,
      skippedManualReviewStudents: plan.review.length,
      safeStudents: plan.safe.length,
      note: 'Hanya nama dengan satu baris master dan student_id yang konsisten yang diproses. Kelompok ambigu tidak diubah.'
    };
  } finally {
    lock.releaseLock();
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    studentIdNormalizeNameV55: studentIdNormalizeNameV55,
    studentIdMigrationCollectV55: studentIdMigrationCollectV55,
    previewStudentIdMigrationV55: previewStudentIdMigrationV55,
    applyStudentIdMigrationV55: applyStudentIdMigrationV55
  };
}
