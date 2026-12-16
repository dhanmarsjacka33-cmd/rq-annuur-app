/**
 * RQ AN-NUUR — CANONICAL NAME MIGRATION V74
 *
 * Canonical name: Alhazyf Yusuf Firdaus
 * Confirmed alias: Al-Hazyf Yusuf Firdaus
 * Confirmed context: TPQ | B
 *
 * Preview is read-only. Apply is all-or-nothing and refuses to write if the
 * identity has more than one student_id, an unexpected context, or an ID owner
 * conflict. It never creates/deletes rows or changes student_id/record_id.
 *
 * Run previewCanonicalizeAlhazyfYusufFirdausV74() first.
 * After checking the preview and backing up the spreadsheet, run:
 * applyCanonicalizeAlhazyfYusufFirdausV74('APPLY_CANONICAL_NAME_ALHAZYF_V74')
 */

function alhazyfNameKeyV74_(value) {
  var s = String(value == null ? '' : value).normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (s === 'al hazyf yusuf firdaus' || s === 'alhazyf yusuf firdaus') {
    return 'alhazyf yusuf firdaus';
  }
  return s;
}

function buildAlhazyfCanonicalNamePlanV74_() {
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var canonicalName = 'Alhazyf Yusuf Firdaus';
  var targetKey = 'alhazyf yusuf firdaus';
  var allowedContext = 'tpq|b';
  var definitions = [
    { name: 'Data', field: 'child_name', required: true, contextual: true },
    { name: 'KeuanganSantri', field: 'child_name', required: true, contextual: true },
    { name: 'MasterSantri', field: 'nama', required: true, contextual: true },
    { name: 'FotoSantri', field: 'child_name', required: false, contextual: false },
    { name: 'Pencapaian', field: 'child_name', required: false, contextual: false }
  ];
  var sheets = {};
  var blockers = [];
  var skipped = [];
  var changes = [];
  var allRows = [];

  definitions.forEach(function(def) {
    var sheet = ss.getSheetByName(def.name);
    if (!sheet) {
      sheets[def.name] = null;
      if (def.required) blockers.push({ sheet: def.name, reason: 'SHEET_WAJIB_TIDAK_DITEMUKAN' });
      return;
    }
    var values = sheet.getDataRange().getValues();
    var headers = values.length
      ? values[0].map(function(h) { return String(h || '').trim(); })
      : [];
    var nameIndex = headers.indexOf(def.field);
    var idIndex = headers.indexOf('student_id');
    var unitIndex = headers.indexOf('unit');
    var classIndex = headers.indexOf('kelas');
    var contextJsonIndex = headers.indexOf('contexts_json');
    if (nameIndex < 0 || idIndex < 0) {
      if (def.required) blockers.push({ sheet: def.name, reason: 'KOLOM_NAMA_ATAU_STUDENT_ID_TIDAK_DITEMUKAN' });
      sheets[def.name] = { sheet: sheet, headers: headers, values: values, rows: [], definition: def };
      return;
    }
    var rows = values.slice(1).map(function(row, i) {
      var item = {
        rowNumber: i + 2,
        name: String(row[nameIndex] || '').trim(),
        id: String(row[idIndex] || '').trim(),
        unit: unitIndex < 0 ? '' : String(row[unitIndex] || '').trim(),
        kelas: classIndex < 0 ? '' : String(row[classIndex] || '').trim(),
        contextsJson: contextJsonIndex < 0 ? '' : String(row[contextJsonIndex] || '').trim()
      };
      item.matches = alhazyfNameKeyV74_(item.name) === targetKey;
      item.hasContext = !!item.unit || !!item.kelas;
      item.context = item.unit && item.kelas
        ? item.unit.toLowerCase() + '|' + item.kelas.toLowerCase()
        : '';
      item.sheetName = def.name;
      item.nameIndex = nameIndex;
      item.idIndex = idIndex;
      item.sheet = sheet;
      return item;
    });
    sheets[def.name] = { sheet: sheet, headers: headers, values: values, rows: rows, definition: def };
    rows.forEach(function(row) { allRows.push(row); });
  });

  var masterRows = (sheets.MasterSantri && sheets.MasterSantri.rows || []).filter(function(r) { return r.matches; });
  var masterIds = [];
  masterRows.forEach(function(row) {
    if (row.id && masterIds.indexOf(row.id) === -1) masterIds.push(row.id);
  });
  if (!masterRows.length) blockers.push({ reason: 'MASTER_SANTRI_ALHAZYF_TIDAK_DITEMUKAN' });
  if (masterIds.length !== 1) {
    blockers.push({
      reason: 'STUDENT_ID_MASTER_TIDAK_TUNGGAL',
      studentIds: masterIds,
      message: 'Migrasi tidak membuat atau memilih student_id baru.'
    });
  }
  var targetId = masterIds.length === 1 ? masterIds[0] : '';

  masterRows.forEach(function(row) {
    if (row.hasContext && row.context !== allowedContext) {
      blockers.push({ sheet: row.sheetName, row: row.rowNumber, reason: 'KONTEKS_MASTER_DI_LUAR_TPQ_B', context: row.context });
    }
    if (row.contextsJson) {
      try {
        var contexts = JSON.parse(row.contextsJson);
        if (!Array.isArray(contexts)) throw new Error('not_array');
        contexts.forEach(function(value) {
          var ctx = String(value || '').trim().toLowerCase();
          if (ctx && ctx !== allowedContext) {
            blockers.push({ sheet: row.sheetName, row: row.rowNumber, reason: 'CONTEXTS_JSON_DI_LUAR_TPQ_B', context: ctx });
          }
        });
      } catch (error) {
        blockers.push({ sheet: row.sheetName, row: row.rowNumber, reason: 'CONTEXTS_JSON_TIDAK_VALID' });
      }
    }
  });

  // An existing ID may not also belong to another name in the related sheets.
  if (targetId) {
    allRows.forEach(function(row) {
      if (row.id === targetId && row.name && !row.matches) {
        blockers.push({
          sheet: row.sheetName,
          row: row.rowNumber,
          reason: 'STUDENT_ID_DIPAKAI_NAMA_LAIN',
          name: row.name
        });
      }
    });
  }

  function addChange(row, reason) {
    if (row.id && targetId && row.id !== targetId) {
      blockers.push({
        sheet: row.sheetName,
        row: row.rowNumber,
        reason: 'STUDENT_ID_BERBEDA_DARI_MASTER',
        existingStudentId: row.id
      });
      return;
    }
    if (row.name === canonicalName) return;
    changes.push({
      sheet: row.sheetName,
      row: row.rowNumber,
      oldName: row.name,
      newName: canonicalName,
      column: row.nameIndex + 1,
      reason: reason
    });
  }

  (sheets.Data && sheets.Data.rows || []).filter(function(r) { return r.matches; }).forEach(function(row) {
    if (row.hasContext && row.context !== allowedContext) {
      blockers.push({ sheet: row.sheetName, row: row.rowNumber, reason: 'RIWAYAT_DI_LUAR_TPQ_B', context: row.context });
    } else if (row.id === targetId || row.context === allowedContext) {
      addChange(row, 'ID_COCOK_ATAU_KONTEKS_TPQ_B');
    } else {
      skipped.push({ sheet: row.sheetName, row: row.rowNumber, name: row.name, reason: 'TANPA_ID_DAN_KONTEKS_TIDAK_LENGKAP' });
    }
  });

  (sheets.KeuanganSantri && sheets.KeuanganSantri.rows || []).filter(function(r) { return r.matches; }).forEach(function(row) {
    if (row.hasContext && row.context !== allowedContext) {
      blockers.push({ sheet: row.sheetName, row: row.rowNumber, reason: 'TRANSAKSI_DI_LUAR_TPQ_B', context: row.context });
    } else if (row.id === targetId || row.context === allowedContext) {
      addChange(row, 'ID_COCOK_ATAU_KONTEKS_TPQ_B');
    } else {
      skipped.push({ sheet: row.sheetName, row: row.rowNumber, name: row.name, reason: 'TANPA_ID_DAN_KONTEKS_TIDAK_LENGKAP' });
    }
  });

  masterRows.forEach(function(row) {
    if (row.id && row.id !== targetId) return;
    if (row.context && row.context !== allowedContext) return;
    if (row.context === allowedContext || row.id === targetId) {
      addChange(row, 'MASTER_SANTRI_TERKONFIRMASI');
    } else {
      skipped.push({ sheet: row.sheetName, row: row.rowNumber, name: row.name, reason: 'MASTER_TANPA_ID_DAN_KONTEKS' });
    }
  });

  ['FotoSantri', 'Pencapaian'].forEach(function(sheetName) {
    (sheets[sheetName] && sheets[sheetName].rows || []).filter(function(r) { return r.matches; }).forEach(function(row) {
      if (row.id && row.id !== targetId) {
        blockers.push({ sheet: row.sheetName, row: row.rowNumber, reason: 'MEDIA_MEMILIKI_STUDENT_ID_BERBEDA', existingStudentId: row.id });
      } else if (row.id === targetId) {
        addChange(row, 'STUDENT_ID_COCOK');
      } else {
        skipped.push({ sheet: row.sheetName, row: row.rowNumber, name: row.name, reason: 'MEDIA_LAMA_TANPA_STUDENT_ID' });
      }
    });
  });

  // Wali account labels are updated only when the account explicitly links this student_id.
  var akun = ss.getSheetByName('Akun');
  if (akun && akun.getLastRow() > 1 && targetId) {
    var accountValues = akun.getDataRange().getValues();
    var accountHeaders = accountValues[0].map(function(h) { return String(h || '').trim(); });
    var roleIndex = accountHeaders.indexOf('Role');
    var relatedIndex = accountHeaders.indexOf('Nama_Terkait');
    var idsIndex = accountHeaders.indexOf('student_ids');
    if (roleIndex >= 0 && relatedIndex >= 0 && idsIndex >= 0) {
      for (var a = 1; a < accountValues.length; a++) {
        var role = String(accountValues[a][roleIndex] || '').trim().toLowerCase();
        var ids = String(accountValues[a][idsIndex] || '').split(',').map(function(v) { return v.trim(); }).filter(Boolean);
        if (role !== 'wali' || ids.indexOf(targetId) === -1) continue;
        var oldValue = String(accountValues[a][relatedIndex] || '');
        var names = oldValue.split(',').map(function(value) {
          var trimmed = value.trim();
          return alhazyfNameKeyV74_(trimmed) === targetKey ? canonicalName : trimmed;
        });
        var newValue = names.join(', ');
        if (newValue !== oldValue) {
          changes.push({
            sheet: 'Akun',
            row: a + 1,
            oldName: oldValue,
            newName: newValue,
            column: relatedIndex + 1,
            reason: 'AKUN_WALI_TERHUBUNG_DENGAN_STUDENT_ID'
          });
        }
      }
    }
  }

  var bySheet = {};
  changes.forEach(function(change) { bySheet[change.sheet] = (bySheet[change.sheet] || 0) + 1; });
  return {
    ok: blockers.length === 0 && !!targetId,
    mode: 'READ_ONLY_CANONICAL_NAME_PREVIEW_V74',
    canonicalName: canonicalName,
    confirmedContext: 'TPQ | B',
    studentId: targetId,
    blockers: blockers,
    changes: changes,
    skipped: skipped,
    counts: {
      studentIdMaster: masterIds.length,
      totalChanges: changes.length,
      changesBySheet: bySheet,
      skippedRows: skipped.length,
      blockers: blockers.length
    },
    note: 'Pratinjau hanya membaca spreadsheet. Tidak membuat ID, menulis, menghapus, atau mengubah record_id/nilai/status/tanggal.'
  };
}

function previewCanonicalizeAlhazyfYusufFirdausV74() {
  var result = buildAlhazyfCanonicalNamePlanV74_();
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

function applyCanonicalizeAlhazyfYusufFirdausV74(confirmation) {
  if (String(confirmation || '') !== 'APPLY_CANONICAL_NAME_ALHAZYF_V74') {
    throw new Error('Migrasi dibatalkan. Frasa konfirmasi tidak cocok.');
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('Aplikasi sedang memproses data lain. Coba lagi nanti.');
  try {
    var plan = buildAlhazyfCanonicalNamePlanV74_();
    if (!plan.ok) {
      return {
        ok: false,
        mode: 'BLOCKED_NO_WRITE',
        blockers: plan.blockers,
        counts: plan.counts,
        note: 'Tidak ada perubahan yang diterapkan karena prasyarat identitas belum terpenuhi.'
      };
    }
    var ss = SpreadsheetApp.openByUrl(SHEET_URL);
    var updated = {};
    plan.changes.forEach(function(change) {
      var sheet = ss.getSheetByName(change.sheet);
      if (!sheet) throw new Error('Sheet berubah saat penerapan: ' + change.sheet);
      var cell = sheet.getRange(change.row, change.column);
      var current = String(cell.getValue() || '');
      if (change.sheet === 'Akun') {
        if (current !== change.oldName) throw new Error('Data Akun berubah sejak pratinjau. Jalankan preview ulang.');
      } else if (current.trim() !== change.oldName) {
        throw new Error('Nama berubah sejak pratinjau pada ' + change.sheet + ' baris ' + change.row + '. Jalankan preview ulang.');
      }
      cell.setValue(change.newName);
      updated[change.sheet] = (updated[change.sheet] || 0) + 1;
    });
    return {
      ok: true,
      mode: 'CANONICAL_NAME_APPLIED_V74',
      canonicalName: 'Alhazyf Yusuf Firdaus',
      studentIdPreserved: plan.studentId,
      updatedRowsBySheet: updated,
      totalUpdated: plan.changes.length,
      skippedRows: plan.skipped.length,
      note: 'Hanya sel nama yang diperbarui. student_id, record_id, tanggal, nilai, status, dan baris lain tetap.'
    };
  } finally {
    lock.releaseLock();
  }
}
