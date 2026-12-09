/* ==========================================================
   RQ AN-NUUR — BACKEND v5.5 SECURE (TERINTEGRASI)
   Basis: v5.4 + perbaikan pencocokan nama santri
   Keamanan: sesi tervalidasi, pembatasan role, hash password PBKDF2
   ========================================================== */

function getSheetUrl() {
  const url = PropertiesService.getScriptProperties().getProperty('SHEET_URL');
  if (!url) throw new Error('SHEET_URL belum diset di Script Properties');
  return url;
}
const SHEET_URL = getSheetUrl();
const SESSION_TTL = 30 * 24 * 60 * 60; // 30 hari tanpa aktivitas

function createSession(username, role) {
  const token = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperty('sess_' + token, JSON.stringify({
    username: username, role: role, created: Date.now()
  }));
  return token;
}

function validateSession(token) {
  if (!token) return null;
  const raw = PropertiesService.getScriptProperties().getProperty('sess_' + token);
  if (!raw) return null;
  return JSON.parse(raw);
}

function destroySession(token) {
  if (token) PropertiesService.getScriptProperties().deleteProperty('sess_' + token);
}

function hashPassword(pwd) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, pwd)
    .map(function(b) { return ('0' + (b & 0xFF).toString(16)).slice(-2); })
    .join('');
}


// Normalisasi nama santri agar pencocokan backend konsisten dengan frontend.
// Tidak mengubah nama asli yang tersimpan di Google Sheets.
function normalizeStudentName(value) {
  if (!value) return '';
  let s = String(value);
  if (typeof s.normalize === 'function') s = s.normalize('NFKD');
  s = s
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = s ? s.split(' ') : [];
  if (words[0] === 'm') words[0] = 'muhammad';
  return words.map(function(word) {
    return word.charAt(0).toUpperCase() + word.slice(1);
  }).join(' ');
}

// ============================================================
// IDENTITAS TETAP SANTRI & GURU — V56
// Tahap awal: siapkan skema dan audit migrasi yang READ-ONLY.
// Tidak membuat ID atau mengubah baris lama sampai migrasi disetujui.
// ============================================================

// student_id tidak bergantung pada kelas/unit karena santri bisa pindah kelas.
// Nama yang sama di beberapa konteks ditandai ambigu dan tidak dimigrasikan otomatis.
function identityNormalizeStudentKeyV56(name, unit, kelas) {
  return securityNormalizeNameV55(name);
}

// Gelar/honorifik diabaikan hanya untuk Sifa Fauziah yang sudah dikonfirmasi pengguna.
// Variasi nama data produksi: "Ustadzah Sifa Fauziah Dwi Dara, S.Kim"
// dan "Ustadzah Sifa Fauziah Dwi Dara, S.Si". Gelar guru lain tetap dipertahankan.
function identityNormalizeTeacherKeyV56(name) {
  var normalized = securityNormalizeNameV55(name);
  var base = normalized
    .replace(/^(?:ustadzah|ustadz)\s+/, '')
    .replace(/(?:\s+(?:(?:s|m)\s*(?:pd|ag|kim|kom|si|sos|e|m|th|hum|h|psi|t)(?:\s+i)?|amd))+$/g, '')
    .trim();
  if (base === 'sifa fauziah' || base === 'sifa fauziah dwi dara') return 'sifa fauziah';
  return normalized;
}

function identityReadRowsV56(ss, sheetName) {
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getDataRange().getValues();
  var headers = values[0].map(function(h) { return String(h || '').trim(); });
  return values.slice(1).map(function(row, index) {
    var obj = { __row: index + 2 };
    headers.forEach(function(h, i) { obj[h] = row[i]; });
    return obj;
  });
}

function identityBuildLookupMapsV56(ss) {
  var studentByKey = {}, studentByName = {}, studentContexts = {}, guruByKey = {};
  identityReadRowsV56(ss, 'MasterSantri').forEach(function(r) {
    var id = String(r.student_id || '').trim();
    if (!id) return;
    var key = identityNormalizeStudentKeyV56(r.nama, r.unit, r.kelas);
    if (key) {
      if (Object.prototype.hasOwnProperty.call(studentByKey, key) && studentByKey[key] !== id) studentByKey[key] = '__CONFLICT__';
      else if (!Object.prototype.hasOwnProperty.call(studentByKey, key)) studentByKey[key] = id;
    }
    var nameKey = securityNormalizeNameV55(r.nama);
    if (nameKey) {
      if (Object.prototype.hasOwnProperty.call(studentByName, nameKey) && studentByName[nameKey] !== id) studentByName[nameKey] = '__CONFLICT__';
      else if (!Object.prototype.hasOwnProperty.call(studentByName, nameKey)) studentByName[nameKey] = id;
    }
    if (!studentContexts[id]) studentContexts[id] = [];
    try {
      var savedContexts = JSON.parse(String(r.contexts_json || '[]'));
      if (Array.isArray(savedContexts)) savedContexts.forEach(function(context) {
        if (context && studentContexts[id].indexOf(String(context)) === -1) studentContexts[id].push(String(context));
      });
    } catch (err) {}
    var currentContext = String(r.unit || '').trim().toLowerCase() + '|' + String(r.kelas || '').trim().toLowerCase();
    if (currentContext !== '|' && studentContexts[id].indexOf(currentContext) === -1) studentContexts[id].push(currentContext);
  });
  identityReadRowsV56(ss, 'MasterGuru').forEach(function(r) {
    var id = String(r.guru_id || '').trim();
    if (!id) return;
    var keys = [String(r.nama_kunci || '').trim(), identityNormalizeTeacherKeyV56(r.nama)];
    try {
      var aliases = JSON.parse(String(r.alias_json || '[]'));
      if (Array.isArray(aliases)) aliases.forEach(function(alias) { keys.push(identityNormalizeTeacherKeyV56(alias)); });
    } catch (err) {}
    keys.filter(Boolean).forEach(function(key) {
      if (Object.prototype.hasOwnProperty.call(guruByKey, key) && guruByKey[key] !== id) guruByKey[key] = '__CONFLICT__';
      else if (!Object.prototype.hasOwnProperty.call(guruByKey, key)) guruByKey[key] = id;
    });
  });
  return { studentByKey: studentByKey, studentByName: studentByName, studentContexts: studentContexts, guruByKey: guruByKey };
}

function identityResolveStudentIdV56(name, unit, kelas, maps) {
  var key = identityNormalizeStudentKeyV56(name, unit, kelas);
  var id = key && maps.studentByKey[key];
  if (!id || id === '__CONFLICT__') {
    var nameKey = securityNormalizeNameV55(name);
    id = nameKey && maps.studentByName[nameKey];
  }
  if (!id || id === '__CONFLICT__') return '';
  var unitValue = String(unit || '').trim().toLowerCase();
  var classValue = String(kelas || '').trim().toLowerCase();
  if (unitValue && classValue) {
    var context = unitValue + '|' + classValue;
    var allowedContexts = maps.studentContexts[id] || [];
    if (allowedContexts.length && allowedContexts.indexOf(context) === -1) return '';
  }
  return id;
}

function identityAttachIdsV56(sheetName, record, maps) {
  var copy = Object.assign({}, record || {});
  maps = maps || { studentByKey: {}, studentByName: {}, studentContexts: {}, guruByKey: {} };
  if (!copy.student_id && copy.child_name) {
    var studentId = identityResolveStudentIdV56(copy.child_name, copy.unit, copy.kelas, maps);
    if (studentId) copy.student_id = studentId;
  }
  if (!copy.guru_id && copy.guru) {
    var teacherKey = identityNormalizeTeacherKeyV56(copy.guru);
    if (teacherKey && maps.guruByKey[teacherKey] && maps.guruByKey[teacherKey] !== '__CONFLICT__') copy.guru_id = maps.guruByKey[teacherKey];
  }
  return copy;
}

// Audit ini hanya membaca Spreadsheet (read-only); apply ID dijalankan terpisah dengan token konfirmasi.
// setelah backend V56 dipasang; tidak membuat sheet, ID, atau mengubah data.
function previewIdentityMigrationV56() {
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var dataRows = identityReadRowsV56(ss, 'Data');
  var attendanceRows = identityReadRowsV56(ss, 'AbsensiGuru');
  var financeRows = identityReadRowsV56(ss, 'KeuanganSantri');
  var photoRows = identityReadRowsV56(ss, 'FotoSantri');
  var achievementRows = identityReadRowsV56(ss, 'Pencapaian');
  var accountRows = identityReadRowsV56(ss, 'Akun');
  var salaryRows = identityReadRowsV56(ss, 'RekapGaji');

  var students = {};
  function addStudent(row, source) {
    var name = String(row.child_name || '').trim();
    var unit = String(row.unit || '').trim();
    var kelas = String(row.kelas || '').trim();
    if (!name || !unit || !kelas) return;
    var key = identityNormalizeStudentKeyV56(name, unit, kelas);
    if (!students[key]) students[key] = { key: key, name: name, unit: unit, kelas: kelas, contexts: [], sources: {}, rows: 0, masterRows: 0, masterRowKeys: [], active: false, ambiguous: false, ambiguityReasons: [] };
    var contextKey = unit.toLowerCase() + '|' + kelas.toLowerCase();
    if (students[key].contexts.indexOf(contextKey) === -1) students[key].contexts.push(contextKey);
    if (students[key].contexts.length > 1) {
      students[key].ambiguous = true;
      if (students[key].ambiguityReasons.indexOf('MULTIPLE_UNIT_CLASS_CONTEXTS') === -1) students[key].ambiguityReasons.push('MULTIPLE_UNIT_CLASS_CONTEXTS');
    }
    students[key].sources[source] = (students[key].sources[source] || 0) + 1;
    if (source === 'Data master') {
      students[key].active = true;
      students[key].masterRows++;
      var masterRowKey = String(row.record_id || row.__row || '');
      if (masterRowKey && students[key].masterRowKeys.indexOf(masterRowKey) === -1) students[key].masterRowKeys.push(masterRowKey);
      if (students[key].masterRowKeys.length > 1) {
        students[key].ambiguous = true;
        if (students[key].ambiguityReasons.indexOf('MULTIPLE_MASTER_ROWS') === -1) students[key].ambiguityReasons.push('MULTIPLE_MASTER_ROWS');
      }
    }
    students[key].rows++;
  }
  dataRows.forEach(function(r) {
    if (!String(r.type || '').trim()) addStudent(r, 'Data master');
    else if (r.child_name) addStudent(r, 'Data riwayat');
  });
  financeRows.forEach(function(r) { addStudent(r, 'KeuanganSantri'); });
  photoRows.forEach(function(r) { addStudent(r, 'FotoSantri'); });
  achievementRows.forEach(function(r) { addStudent(r, 'Pencapaian'); });

  var teachers = {};
  function addTeacher(value, source) {
    var name = String(value || '').trim();
    var key = identityNormalizeTeacherKeyV56(name);
    if (!name || !key) return;
    if (!teachers[key]) teachers[key] = { key: key, canonicalName: name, aliases: [], sources: {}, rows: 0, active: false };
    if (teachers[key].aliases.indexOf(name) === -1) teachers[key].aliases.push(name);
    teachers[key].sources[source] = (teachers[key].sources[source] || 0) + 1;
    if (source === 'Data master') teachers[key].active = true;
    teachers[key].rows++;
  }
  dataRows.forEach(function(r) { if (r.guru) addTeacher(r.guru, String(r.type || '').trim() ? 'Data riwayat' : 'Data master'); });
  attendanceRows.forEach(function(r) { addTeacher(r.guru, 'AbsensiGuru'); });
  accountRows.forEach(function(r) { addTeacher(r.Nama_Terkait, 'Akun'); });
  salaryRows.forEach(function(r) { addTeacher(r.guru, 'RekapGaji'); });

  var studentList = Object.keys(students).map(function(k) { return students[k]; });
  var teacherList = Object.keys(teachers).map(function(k) { return teachers[k]; });
  studentList.sort(function(a, b) { return a.name.localeCompare(b.name, 'id'); });
  teacherList.sort(function(a, b) { return a.canonicalName.localeCompare(b.canonicalName, 'id'); });

  return {
    ok: true,
    mode: 'READ_ONLY_PREVIEW',
    message: 'Audit selesai. Tidak ada sheet, ID, atau baris data yang dibuat/diubah.',
    counts: {
      studentIdentities: studentList.length,
      teacherIdentities: teacherList.length,
      sifaFauziahAliasGroup: teacherList.filter(function(t) { return t.key === 'sifa fauziah'; }).length,
      dataRows: dataRows.length,
      attendanceRows: attendanceRows.length
    },
    students: studentList,
    teachers: teacherList
  };
}

// Audit detail read-only untuk melihat baris master yang berulang dalam satu konteks.
// Tidak membuat sheet/ID dan tidak menulis atau menghapus data.
function auditDetailBarisMasterSantriV56() {
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var preview = previewIdentityMigrationV56();
  var dataRows = identityReadRowsV56(ss, 'Data');
  var candidates = preview.students.filter(function(item) {
    return item.contexts.length === 1 &&
      item.ambiguityReasons &&
      item.ambiguityReasons.indexOf('MULTIPLE_MASTER_ROWS') !== -1;
  }).slice(0, 5);

  var result = candidates.map(function(item) {
    var rows = dataRows.filter(function(row) {
      return !String(row.type || '').trim() &&
        identityNormalizeStudentKeyV56(row.child_name, row.unit, row.kelas) === item.key;
    }).map(function(row) {
      return {
        baris: row.__row,
        record_id: String(row.record_id || ''),
        nama: String(row.child_name || ''),
        unit: String(row.unit || ''),
        kelas: String(row.kelas || ''),
        guru: String(row.guru || '')
      };
    });
    return {
      nama: item.name,
      konteks: item.contexts,
      jumlahBarisMaster: item.masterRows,
      alasanPerluPemeriksaan: item.ambiguityReasons,
      rincianBaris: rows
    };
  });
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

// Audit lanjutan untuk memeriksa SEMUA identitas santri yang memiliki lebih dari satu
// baris master di sheet Data. Bisa dijalankan per halaman: (offset, limit).
// Contoh: auditLanjutanBarisMasterSantriV56(0, 5), lalu gunakan nextOffset.
// Hanya membaca data; tidak membuat ID, menulis, mengubah, atau menghapus baris.
function auditLanjutanBarisMasterSantriV56(offset, limit) {
  var start = Math.max(0, Math.floor(Number(offset) || 0));
  var pageSize = Math.min(10, Math.max(1, Math.floor(Number(limit) || 5)));
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var dataRows = identityReadRowsV56(ss, 'Data');
  var groups = {};

  function auditValue(value) {
    if (value instanceof Date) return value.toISOString();
    if (value === null || value === undefined) return '';
    return String(value).trim();
  }

  function uniqueValues(values) {
    var seen = {};
    return values.map(function(value) { return String(value || '').trim(); })
      .filter(function(value) {
        if (!value || seen[value]) return false;
        seen[value] = true;
        return true;
      });
  }

  dataRows.forEach(function(row) {
    if (String(row.type || '').trim()) return;

    var name = String(row.child_name || '').trim();
    var unit = String(row.unit || '').trim();
    var kelas = String(row.kelas || '').trim();
    if (!name || !unit || !kelas) return;

    var key = identityNormalizeStudentKeyV56(name, unit, kelas);
    if (!key) return;
    if (!groups[key]) {
      groups[key] = { key: key, names: [], contexts: [], rows: [] };
    }

    if (groups[key].names.indexOf(name) === -1) groups[key].names.push(name);
    var context = unit.toLowerCase() + '|' + kelas.toLowerCase();
    if (groups[key].contexts.indexOf(context) === -1) groups[key].contexts.push(context);
    groups[key].rows.push(row);
  });

  var candidates = Object.keys(groups).map(function(key) { return groups[key]; })
    .filter(function(group) { return group.rows.length > 1; })
    .sort(function(a, b) { return a.names[0].localeCompare(b.names[0], 'id'); });

  var totalBaris = candidates.reduce(function(total, group) {
    return total + group.rows.length;
  }, 0);

  var excludedFields = {
    __row: true,
    record_id: true,
    latitude: true,
    longitude: true
  };

  var page = candidates.slice(start, start + pageSize);
  var details = page.map(function(group) {
    var fieldSet = {};
    group.rows.forEach(function(row) {
      Object.keys(row).forEach(function(field) {
        if (!excludedFields[field]) fieldSet[field] = true;
      });
    });

    var compareFields = Object.keys(fieldSet).sort();
    var differingFields = compareFields.filter(function(field) {
      var seen = {};
      group.rows.forEach(function(row) {
        seen['
// Fungsi ini hanya mengisi ID kosong; tidak menimpa ID yang sudah ada
// dan tidak menghapus baris. Tidak dipanggil otomatis oleh aplikasi.
function applyIdentityMigrationV56(confirmation) {
  if (String(confirmation || '') !== 'SETUJUI_MIGRASI_IDENTITAS_V56') {
    return { ok: false, error: 'KONFIRMASI_DIBUTUHKAN', message: 'Gunakan token SETUJUI_MIGRASI_IDENTITAS_V56 setelah memeriksa preview.' };
  }

  checkAndInitSheets();
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var preview = previewIdentityMigrationV56();
  var now = new Date();
  var conflicts = [];

  var existingStudents = identityReadRowsV56(ss, 'MasterSantri');
  var studentIds = {};
  existingStudents.forEach(function(r) {
    var key = identityNormalizeStudentKeyV56(r.nama, r.unit, r.kelas);
    var id = String(r.student_id || '').trim();
    if (!key || !id) return;
    if (Object.prototype.hasOwnProperty.call(studentIds, key) && studentIds[key] !== id) studentIds[key] = '__CONFLICT__';
    else if (!Object.prototype.hasOwnProperty.call(studentIds, key)) studentIds[key] = id;
  });
  var studentSheet = ss.getSheetByName('MasterSantri');
  var newStudentRows = [];
  preview.students.forEach(function(item) {
    if (item.ambiguous) {
      conflicts.push({ type: 'student', key: item.key, reason: 'Nama santri muncul pada lebih dari satu kombinasi unit/kelas; perlu verifikasi agar tidak salah menggabungkan orang' });
      return;
    }
    if (Object.prototype.hasOwnProperty.call(studentIds, item.key)) {
      if (studentIds[item.key] === '__CONFLICT__') conflicts.push({ type: 'student', key: item.key, reason: 'Beberapa student_id berbeda untuk identitas yang sama' });
      return;
    }
    var id = 'STU_' + Utilities.getUuid().replace(/-/g, '');
    studentIds[item.key] = id;
    newStudentRows.push({ student_id: id, nama: item.name, unit: item.unit, kelas: item.kelas, status: item.active ? 'aktif' : 'arsip', contexts_json: JSON.stringify(item.contexts), created_at: now, updated_at: now });
  });
  if (newStudentRows.length) {
    var studentHeaders = studentSheet.getRange(1, 1, 1, studentSheet.getLastColumn()).getValues()[0].map(function(h) { return String(h || '').trim(); });
    var studentValues = newStudentRows.map(function(item) { return studentHeaders.map(function(h) { return item[h] !== undefined ? item[h] : ''; }); });
    studentSheet.getRange(studentSheet.getLastRow() + 1, 1, studentValues.length, studentHeaders.length).setValues(studentValues);
  }

  var existingGuruMaps = identityBuildLookupMapsV56(ss);
  var guruSheet = ss.getSheetByName('MasterGuru');
  var newGuruRows = [];
  preview.teachers.forEach(function(item) {
    if (Object.prototype.hasOwnProperty.call(existingGuruMaps.guruByKey, item.key)) {
      if (existingGuruMaps.guruByKey[item.key] === '__CONFLICT__') conflicts.push({ type: 'teacher', key: item.key, reason: 'Beberapa guru_id berbeda untuk identitas yang sama' });
      return;
    }
    var id = 'GRU_' + Utilities.getUuid().replace(/-/g, '');
    existingGuruMaps.guruByKey[item.key] = id;
    newGuruRows.push([id, item.canonicalName, item.key, JSON.stringify(item.aliases), item.active ? 'aktif' : 'nonaktif', now, now]);
  });
  if (newGuruRows.length) guruSheet.getRange(guruSheet.getLastRow() + 1, 1, newGuruRows.length, 7).setValues(newGuruRows);

  var maps = identityBuildLookupMapsV56(ss);
  var updated = {};
  function fillIdColumn(sheetName, idHeader, kind) {
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet || sheet.getLastRow() < 2) return 0;
    var values = sheet.getDataRange().getValues();
    var headers = values[0].map(function(h) { return String(h || '').trim(); });
    var idIndex = headers.indexOf(idHeader);
    var nameIndex = headers.indexOf(arguments.length > 3 && arguments[3] ? arguments[3] : (kind === 'student' ? 'child_name' : 'guru'));
    if (idIndex < 0 || nameIndex < 0) return 0;
    var unitIndex = headers.indexOf('unit'), classIndex = headers.indexOf('kelas');
    var output = [], count = 0;
    for (var i = 1; i < values.length; i++) {
      var currentId = String(values[i][idIndex] || '').trim();
      var id = currentId;
      var name = String(values[i][nameIndex] || '').trim();
      if (!id && name && kind === 'student') {
        id = identityResolveStudentIdV56(name, unitIndex < 0 ? '' : values[i][unitIndex], classIndex < 0 ? '' : values[i][classIndex], maps);
      } else if (!id && name && kind === 'teacher') {
        var teacherKey = identityNormalizeTeacherKeyV56(name);
        id = teacherKey && maps.guruByKey[teacherKey];
        if (id === '__CONFLICT__') id = '';
      }
      if (id && !currentId) count++;
      output.push([id || currentId]);
    }
    if (count) sheet.getRange(2, idIndex + 1, output.length, 1).setValues(output);
    return count;
  }

  updated.DataStudent = fillIdColumn('Data', 'student_id', 'student');
  updated.DataGuru = fillIdColumn('Data', 'guru_id', 'teacher');
  updated.KeuanganSantri = fillIdColumn('KeuanganSantri', 'student_id', 'student');
  updated.FotoSantri = fillIdColumn('FotoSantri', 'student_id', 'student');
  updated.Pencapaian = fillIdColumn('Pencapaian', 'student_id', 'student');
  updated.AbsensiGuru = fillIdColumn('AbsensiGuru', 'guru_id', 'teacher');
  updated.RekapGaji = fillIdColumn('RekapGaji', 'guru_id', 'teacher');
  updated.AkunGuru = fillIdColumn('Akun', 'guru_id', 'teacher', 'Nama_Terkait');

  var akun = ss.getSheetByName('Akun');
  if (akun && akun.getLastRow() > 1) {
    var accountData = akun.getDataRange().getValues();
    var accountHeaders = accountData[0].map(function(h) { return String(h || '').trim(); });
    var nameCol = accountHeaders.indexOf('Nama_Terkait');
    var roleCol = accountHeaders.indexOf('Role');
    var idsCol = accountHeaders.indexOf('student_ids');
    if (nameCol >= 0 && roleCol >= 0 && idsCol >= 0) {
      var out = [], changed = 0;
      for (var a = 1; a < accountData.length; a++) {
        var current = String(accountData[a][idsCol] || '').trim();
        var role = String(accountData[a][roleCol] || '').trim().toLowerCase();
        var ids = [];
        if (!current && role === 'wali') {
          String(accountData[a][nameCol] || '').split(',').map(function(n) {
            var key = securityNormalizeNameV55(n);
            if (key && maps.studentByName[key] && maps.studentByName[key] !== '__CONFLICT__' && ids.indexOf(maps.studentByName[key]) === -1) ids.push(maps.studentByName[key]);
          });
          if (ids.length) changed++;
          current = ids.join(',');
        }
        out.push([current]);
      }
      if (changed) akun.getRange(2, idsCol + 1, out.length, 1).setValues(out);
      updated.AkunWali = changed;
    }
  }

  return {
    ok: true,
    mode: 'APPLIED_FILL_BLANK_IDS',
    created: { students: newStudentRows.length, teachers: newGuruRows.length },
    updated: updated,
    conflicts: conflicts,
    message: 'ID dibuat dan hanya kolom ID yang kosong diisi. ID lama yang sudah terisi tidak ditimpa.'
  };
}

function checkAndInitSheets() {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  let akun = ss.getSheetByName('Akun');
  if (!akun) {
    akun = ss.insertSheet('Akun');
    // Tidak membuat akun contoh/default. Akun harus diisi administrator.
    akun.appendRow(['Username','Password','Role','Nama_Terkait','Nomor_WA','guru_id','student_ids']);
  } else {
    // Kolom identitas hanya ditambahkan di ujung; data akun lama tidak ditimpa.
    initSheet(ss, 'Akun', ['Username','Password','Role','Nama_Terkait','Nomor_WA','guru_id','student_ids']);
  }
  initSheet(ss, 'Data', ['child_name','unit','kelas','guru','type','jilid_number','page_from','surah_number','ayat_count','fluency_stars','date','status','juz','tilawah_surah','tilawah_ayat','attendance_type','attendance_status','subject','points','points_note','points_rule_name','points_rule_active','latitude','longitude','status_geofence','record_id','student_id','guru_id']);
  initSheet(ss, 'KeuanganSantri', ['record_id','date','unit','kelas','child_name','kategori','nominal','keterangan','iuran_range','input_by','student_id']);
  initSheet(ss, 'BukuKas', ['record_id','date','jenis','kategori','nominal','keterangan','input_by']);
  initSheet(ss, 'RekapGaji', ['record_id','date','guru','periode','hadir_sistem','rincian_gaji','total_gaji','guru_id']);
  initSheet(ss, 'MasterKategori', ['record_id','jenis','kategori','aktif']);
  initSheet(ss, 'FotoSantri', ['record_id','child_name','drive_id','url','uploaded_at','student_id']);
  initSheet(ss, 'Pencapaian', ['record_id','child_name','tanggal','jenis','detail','drive_id','url','keterangan','student_id']);
  initSheet(ss, 'LogAktivitas', ['record_id','timestamp','user','aksi','sheet','detail']);
  initSheet(ss, 'AbsensiGuru', ['record_id','date','guru','guru_id','sesi','posisi_1_peran','posisi_1_kelas','posisi_1_tarif','posisi_1_murid','posisi_2_peran','posisi_2_kelas','posisi_2_tarif','posisi_2_murid','posisi_3_peran','posisi_3_kelas','posisi_3_tarif','posisi_3_murid','posisi_4_peran','posisi_4_kelas','posisi_4_tarif','posisi_4_murid','pengganti_untuk','pengganti_peran','pengganti_kelas','pengganti_tarif','pengganti_2_untuk','pengganti_2_peran','pengganti_2_kelas','pengganti_2_tarif','total_fee','latitude','longitude','status_geofence','input_by','catatan']);
  initSheet(ss, 'AuditKeuangan', ['record_id','timestamp','user','aksi','sheet','record_id_target','data_lama','data_baru']);
  initSheet(ss, 'MasterSantri', ['student_id','nama','unit','kelas','status','contexts_json','created_at','updated_at']);
  initSheet(ss, 'MasterGuru', ['guru_id','nama','nama_kunci','alias_json','status','created_at','updated_at']);

  const mk = ss.getSheetByName('MasterKategori');
  if (mk && mk.getLastRow() <= 1) {
    const defaults = [
      ['Pemasukan','Infaq/Sedekah'],['Pemasukan','SPP/Iuran'],['Pemasukan','Daftar Ulang'],
      ['Pemasukan','Seragam'],['Pemasukan','Buku'],['Pemasukan','Donasi'],['Pemasukan','Lainnya'],
      ['Pengeluaran','Operasional'],['Pengeluaran','Gaji Guru'],['Pengeluaran','Transport Guru'],
      ['Pengeluaran','Inventaris'],['Pengeluaran','Konsumsi'],['Pengeluaran','Listrik/Air'],['Pengeluaran','Lainnya']
    ];
    defaults.forEach(function(pair, i) {
      mk.appendRow(['MK_' + Date.now() + '_' + i, pair[0], pair[1], true]);
    });
  }
}

function initSheet(ss, name, headers) {
  let s = ss.getSheetByName(name);
  if (!s) {
    s = ss.insertSheet(name);
    s.appendRow(headers);
  } else {
    const existing = s.getRange(1, 1, 1, Math.max(1, s.getLastColumn())).getValues()[0];
    const missing = headers.filter(function(h) { return !existing.includes(h); });
    if (missing.length > 0) {
      s.getRange(1, existing.length + 1, 1, missing.length).setValues([missing]);
    }
  }
}

function doGet(e) {
  return secureHandleRequestV55(e, 'GET');
}

function doPost(e) {
  return secureHandleRequestV55(e, 'POST');
}

// Menangani preflight request (CORS)
function doOptions(e) {
  return ContentService.createTextOutput('')
    .setMimeType(ContentService.MimeType.TEXT)
    .setHeader('Access-Control-Allow-Origin', '*')
    .setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
    .setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

// (Fungsi doOptions ganda telah dihapus)

function handleRequest(e) {
  try {
    let p = {};
    if (e && e.postData && e.postData.contents) p = JSON.parse(e.postData.contents);
    else if (e && e.parameter) p = e.parameter;

    const action = p.action;
    let result;

    const PUBLIC_ACTIONS = ['login', 'ping'];
    if (PUBLIC_ACTIONS.indexOf(action) === -1) {
      const sess = validateSession(p.token);
      if (!sess) {
        return ContentService.createTextOutput(JSON.stringify({
          error: 'SESSION_INVALID', message: 'Sesi tidak valid atau kedaluwarsa. Silakan login ulang.'
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    switch (action) {
      case 'login': result = prosesLogin(p.username, p.password); break;
      case 'logout': destroySession(p.token); result = { sukses: true }; break;
      case 'getAllAppState': result = getAllAppState(p); break;
      case 'saveSheetData': result = saveSheetData(p.sheetName, p.record); break;
      case 'saveBatch': result = saveBatchData(p.sheetName, p.records); break;
      case 'updateSheetData': result = updateSheetData(p.sheetName, p.record); break;
      case 'deleteSheetData': result = deleteSheetData(p.sheetName, p.record); break;
      case 'uploadFoto': result = uploadFoto(p); break;
      case 'logAktivitas': result = logAktivitas(p); break;
      case 'simpanAbsenGuru': result = simpanAbsenGuru(p); break;
      case 'updateAbsenGuru': result = updateAbsenGuru(p); break;
      case 'getKalenderGuru': result = getKalenderGuru(p); break;
      case 'getRekapGaji': result = getRekapGaji(p); break;
      case 'getAuditKeuangan': result = getAuditKeuangan(p); break;
      case 'ping': result = { ok: true, time: new Date().toISOString() }; break;
      default: result = { error: 'Unknown action: ' + action };
    }

    return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ error: err.toString(), stack: err.stack })).setMimeType(ContentService.MimeType.JSON);
  }
}

function validateRecord(sheetName, record) {
  const errors = [];
  if (record.nominal !== undefined && record.nominal !== '') {
    const n = parseFloat(record.nominal);
    if (isNaN(n)) errors.push('Nominal harus angka');
    else if (n < 0) errors.push('Nominal tidak boleh negatif');
    else if (n > 1000000000) errors.push('Nominal tidak wajar (>1 miliar)');
  }
  if (record.date) {
    const d = new Date(record.date);
    const limit = new Date();
    limit.setDate(limit.getDate() + 1);
    if (d > limit) errors.push('Tanggal tidak boleh masa depan');
  }
  if (record.points !== undefined && record.points !== '') {
    const p = parseFloat(record.points);
    if (!isNaN(p) && (p < -1000 || p > 1000)) errors.push('Poin di luar range wajar');
  }
  return errors;
}

function writeAudit(user, aksi, sheetName, recordId, dataLama, dataBaru) {
  try {
    const ss = SpreadsheetApp.openByUrl(SHEET_URL);
    const sheet = ss.getSheetByName('AuditKeuangan');
    if (!sheet) return;
    const id = "AUD_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    sheet.appendRow([id, new Date().toISOString(), user || 'system', aksi, sheetName, recordId, JSON.stringify(dataLama || {}), JSON.stringify(dataBaru || {})]);
  } catch (e) {}
}

function getAuditKeuangan(payload) {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AuditKeuangan');
  if (!sheet) return { sukses: true, data: [] };
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return { sukses: true, data: [] };
  const h = data[0];
  const out = [];
  const limit = payload.limit || 100;
  for (let i = data.length - 1; i >= 1 && out.length < limit; i--) {
    const o = {};
    for (let j = 0; j < h.length; j++) o[h[j]] = data[i][j];
    o.__backendId = o.record_id;
    out.push(o);
  }
  return { sukses: true, data: out };
}

function prosesLogin(username, password) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const data = ss.getSheetByName('Akun').getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0].toString().trim() === username.toString().trim() && data[i][1].toString() === password.toString()) {
      return { sukses: true, username: data[i][0], role: data[i][2], nama_terkait: data[i][3] || "", token: createSession(data[i][0], data[i][2]) };
    }
  }
  return { sukses: false, pesan: "Username atau password salah!" };
}

function simpanAbsenGuru(payload) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const identityMaps = identityBuildLookupMapsV56(ss);
  const r = identityAttachIdsV56('AbsensiGuru', payload.record, identityMaps);
  const today = r.date.split('T')[0];

  const rows = sheet.getDataRange().getValues();
  const h = rows[0];
  const idxDate = h.indexOf('date');
  const idxGuru = h.indexOf('guru');
  const idxSesi = h.indexOf('sesi');
  const idxP1p = h.indexOf('posisi_1_peran');
  const idxP1k = h.indexOf('posisi_1_kelas');
  const idxP2p = h.indexOf('posisi_2_peran');
  const idxP2k = h.indexOf('posisi_2_kelas');
  const idxPg = h.indexOf('pengganti_peran');

  const normGuru = function(s) { return (s || '').toString().toLowerCase().trim(); };
  const normVal = function(s) { return (s || '').toString().toLowerCase().trim(); };

  // ===== VALIDASI 1: Guru sudah absen sesi ini hari ini (case-insensitive) =====
  if (!r.force_override) {
    for (let i = 1; i < rows.length; i++) {
      const rowDateStr = (rows[i][idxDate] instanceof Date)
        ? rows[i][idxDate].toISOString().split('T')[0]
        : rows[i][idxDate].toString().split('T')[0];
      if (rowDateStr !== today) continue;
      if (rows[i][idxSesi] !== r.sesi) continue;
      if (normGuru(rows[i][idxGuru]) === normGuru(r.guru)) {
        return {
          sukses: false,
          error: 'SUDAH_ABSEN',
          message: r.guru + ' sudah absen ' + r.sesi + ' hari ini (baris ' + (i + 1) + '). Yakin mau absen lagi?'
        };
      }
    }
  }

  // ===== VALIDASI 2: Posisi sudah dipegang guru lain di sesi yang sama (case-insensitive) =====
  if (!r.force_override) {
    const usedPositions = new Set();
    for (let i = 1; i < rows.length; i++) {
      const rowDateStr = (rows[i][idxDate] instanceof Date)
        ? rows[i][idxDate].toISOString().split('T')[0]
        : rows[i][idxDate].toString().split('T')[0];
      if (rowDateStr !== today) continue;
      if (rows[i][idxSesi] !== r.sesi) continue;
      if (rows[i][idxP1p]) usedPositions.add(normVal(rows[i][idxP1p]) + '|' + normVal(rows[i][idxP1k]));
      if (rows[i][idxP2p]) usedPositions.add(normVal(rows[i][idxP2p]) + '|' + normVal(rows[i][idxP2k]));
      if (rows[i][h.indexOf('posisi_3_peran')]) usedPositions.add(normVal(rows[i][h.indexOf('posisi_3_peran')]) + '|' + normVal(rows[i][h.indexOf('posisi_3_kelas')]));
      if (rows[i][h.indexOf('posisi_4_peran')]) usedPositions.add(normVal(rows[i][h.indexOf('posisi_4_peran')]) + '|' + normVal(rows[i][h.indexOf('posisi_4_kelas')]));
    }
    const conflicts = [];
    if (r.posisi_1_peran && usedPositions.has(normVal(r.posisi_1_peran) + '|' + normVal(r.posisi_1_kelas))) {
      conflicts.push(r.posisi_1_peran + ' ' + (r.posisi_1_kelas || ''));
    }
    if (r.posisi_2_peran && usedPositions.has(normVal(r.posisi_2_peran) + '|' + normVal(r.posisi_2_kelas))) {
      conflicts.push(r.posisi_2_peran + ' ' + (r.posisi_2_kelas || ''));
    }
    if (conflicts.length > 0) {
      return {
        sukses: false,
        error: 'DUPLIKAT',
        konflik: conflicts,
        message: 'Posisi sudah dipegang guru lain: ' + conflicts.join(', ')
      };
    }
  }

  const t1 = parseInt(r.posisi_1_tarif) || 0;
  const t2 = parseInt(r.posisi_2_tarif) || 0;
  const t3 = parseInt(r.posisi_3_tarif) || 0;
  const t4 = parseInt(r.posisi_4_tarif) || 0;
  const tPengganti = parseInt(r.pengganti_tarif) || 0;
  const tPengganti2 = parseInt(r.pengganti_2_tarif) || 0;
  r.total_fee = t1 + t2 + t3 + t4 + tPengganti + tPengganti2;

  const recordId = r.record_id || "AG_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
  r.record_id = recordId;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const rowData = headers.map(function(h) { return r[h] !== undefined ? r[h] : ''; });
  sheet.appendRow(rowData);
  return { sukses: true, record_id: recordId, total_fee: r.total_fee };
}
function updateAbsenGuru(payload) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const identityMaps = identityBuildLookupMapsV56(ss);
  const r = identityAttachIdsV56('AbsensiGuru', payload.record, identityMaps);
  const targetId = r.record_id || r.__backendId;

  if (!targetId) {
    // Tidak ada record_id → append baru
    return simpanAbsenGuru({ record: r, force_override: true });
  }

  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idI = headers.indexOf('record_id');
  if (idI === -1) return { sukses: false, error: 'Kolom record_id tidak ditemukan' };

  const today = (r.date || '').split('T')[0];
  const normGuru = function(s) { return (s || '').toString().toLowerCase().trim(); };
  const normVal = function(s) { return (s || '').toString().toLowerCase().trim(); };
  const idxDate = headers.indexOf('date');
  const idxGuru = headers.indexOf('guru');
  const idxSesi = headers.indexOf('sesi');

  // Cari baris target
  let targetRow = -1;
  for (let i = 1; i < data.length; i++) {
    if (data[i][idI] === targetId) {
      targetRow = i + 1;
      break;
    }
  }

  if (targetRow === -1) {
    // Record tidak ditemukan → append baru
    return simpanAbsenGuru({ record: r, force_override: true });
  }

  // VALIDASI: cek duplikat terhadap baris LAIN (bukan baris yang diedit)
  for (let i = 1; i < data.length; i++) {
    if (i + 1 === targetRow) continue; // skip baris sendiri
    const rowDateStr = (data[i][idxDate] instanceof Date)
      ? data[i][idxDate].toISOString().split('T')[0]
      : data[i][idxDate].toString().split('T')[0];
    if (rowDateStr !== today) continue;
    if (data[i][idxSesi] !== r.sesi) continue;
    if (normGuru(data[i][idxGuru]) === normGuru(r.guru)) {
      return {
        sukses: false,
        error: 'DUPLIKAT_LAIN',
        message: 'Sudah ada absen ' + r.guru + ' di ' + r.sesi + ' tanggal ini (baris ' + (i + 1) + '). Hapus yang lama dulu.'
      };
    }
  }

  const t1 = parseInt(r.posisi_1_tarif) || 0;
  const t2 = parseInt(r.posisi_2_tarif) || 0;
  const t3 = parseInt(r.posisi_3_tarif) || 0;
  const t4 = parseInt(r.posisi_4_tarif) || 0;
  const tPengganti = parseInt(r.pengganti_tarif) || 0;
  const tPengganti2 = parseInt(r.pengganti_2_tarif) || 0;
  r.total_fee = t1 + t2 + t3 + t4 + tPengganti + tPengganti2;

  r.record_id = targetId;
  const rowData = headers.map(function(h) { return r[h] !== undefined ? r[h] : ''; });

  sheet.getRange(targetRow, 1, 1, rowData.length).setValues([rowData]);
  return { sukses: true, record_id: targetId, total_fee: r.total_fee };
}
// Ubah tanggal dari Google Sheets menjadi YYYY-MM-DD tanpa menggeser hari akibat UTC.
function normalizeAbsensiDateV55(value, timeZone) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, timeZone || 'Asia/Jakarta', 'yyyy-MM-dd');
  }
  var raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  var iso = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  // Format teks lokal Indonesia: DD/MM/YYYY, DD-MM-YYYY, atau DD.MM.YYYY.
  var local = raw.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (local) {
    var day = Number(local[1]), month = Number(local[2]), year = Number(local[3]);
    var check = new Date(year, month - 1, day);
    if (check.getFullYear() === year && check.getMonth() === month - 1 && check.getDate() === day) {
      return String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
    }
  }
  var parsed = new Date(raw);
  if (isNaN(parsed.getTime())) return '';
  return Utilities.formatDate(parsed, timeZone || 'Asia/Jakarta', 'yyyy-MM-dd');
}

// Alias nama hanya untuk guru yang telah dikonfirmasi pengguna sebagai orang yang sama.
// Nama lain tetap dibandingkan lengkap (termasuk gelar) sampai memiliki guru_id.
function normalizeTeacherIdentityV55(value) {
  return identityNormalizeTeacherKeyV56(value);
}

function getKalenderGuru(payload) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return { sukses: true, data: [] };
  const h = rows[0];
  const timeZone = ss.getSpreadsheetTimeZone() || 'Asia/Jakarta';
  const iD = h.indexOf('date'), iG = h.indexOf('guru'), iGId = h.indexOf('guru_id'), iS = h.indexOf('sesi');
  const iP1 = h.indexOf('posisi_1_peran'), iK1 = h.indexOf('posisi_1_kelas'), iT1 = h.indexOf('posisi_1_tarif');
  const iP2 = h.indexOf('posisi_2_peran'), iK2 = h.indexOf('posisi_2_kelas'), iT2 = h.indexOf('posisi_2_tarif');
  const iPu = h.indexOf('pengganti_untuk'), iPp = h.indexOf('pengganti_peran'), iPk = h.indexOf('pengganti_kelas'), iPt = h.indexOf('pengganti_tarif');
  const iTot = h.indexOf('total_fee');
  const gF = payload.guru || '', mF = payload.month || '';
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const rd = normalizeAbsensiDateV55(rows[i][iD], timeZone);
    if (!rd) continue;
    const rowGuruId = iGId === -1 ? '' : String(rows[i][iGId] || '').trim();
    const filterGuruId = String(payload.guru_id || '').trim();
    if (filterGuruId && rowGuruId ? rowGuruId !== filterGuruId : (gF && normalizeTeacherIdentityV55(rows[i][iG]) !== normalizeTeacherIdentityV55(gF))) continue;
    if (mF && !rd.startsWith(mF)) continue;
    out.push({
      date: rd, guru: rows[i][iG], guru_id: iGId === -1 ? '' : rows[i][iGId], sesi: rows[i][iS],
      posisi_1: rows[i][iP1] ? { peran: rows[i][iP1], kelas: rows[i][iK1], tarif: rows[i][iT1] } : null,
      posisi_2: rows[i][iP2] ? { peran: rows[i][iP2], kelas: rows[i][iK2], tarif: rows[i][iT2] } : null,
      pengganti: rows[i][iPu] ? { untuk: rows[i][iPu], peran: rows[i][iPp], kelas: rows[i][iPk], tarif: rows[i][iPt] } : null,
      total_fee: parseInt(rows[i][iTot]) || 0
    });
  }
  return { sukses: true, data: out };
}

function getRekapGaji(payload) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return { sukses: true, totalSesi: 0, totalFee: 0, perPosisi: {}, sesiDetail: [] };
  const h = rows[0];
  const timeZone = ss.getSpreadsheetTimeZone() || 'Asia/Jakarta';
  const iD = h.indexOf('date'), iG = h.indexOf('guru'), iS = h.indexOf('sesi');
  const iP1 = h.indexOf('posisi_1_peran'), iK1 = h.indexOf('posisi_1_kelas'), iT1 = h.indexOf('posisi_1_tarif');
  const iP2 = h.indexOf('posisi_2_peran'), iK2 = h.indexOf('posisi_2_kelas'), iT2 = h.indexOf('posisi_2_tarif');
  const iPu = h.indexOf('pengganti_untuk'), iPp = h.indexOf('pengganti_peran'), iPk = h.indexOf('pengganti_kelas'), iPt = h.indexOf('pengganti_tarif');
  const iGId = h.indexOf('guru_id');
  const gF = payload.guru || '', gId = String(payload.guru_id || '').trim(), sD = payload.startDate || '', eD = payload.endDate || '';
  const perPosisi = {};
  const sesiDetail = [];
  let totalSesi = 0, totalFee = 0;
  for (let i = 1; i < rows.length; i++) {
    const rd = normalizeAbsensiDateV55(rows[i][iD], timeZone);
    if (!rd) continue;
    const rowGuruId = iGId === -1 ? '' : String(rows[i][iGId] || '').trim();
    if (gId && rowGuruId ? rowGuruId !== gId : (gF && normalizeTeacherIdentityV55(rows[i][iG]) !== normalizeTeacherIdentityV55(gF))) continue;
    if (sD && rd < sD) continue;
    if (eD && rd > eD) continue;
    totalSesi++;
    const p1 = { peran: rows[i][iP1], kelas: rows[i][iK1], tarif: parseInt(rows[i][iT1]) || 0 };
    const p2 = { peran: rows[i][iP2], kelas: rows[i][iK2], tarif: parseInt(rows[i][iT2]) || 0 };
    
    const iP3 = h.indexOf('posisi_3_peran'), iK3 = h.indexOf('posisi_3_kelas'), iT3 = h.indexOf('posisi_3_tarif');
    const iP4 = h.indexOf('posisi_4_peran'), iK4 = h.indexOf('posisi_4_kelas'), iT4 = h.indexOf('posisi_4_tarif');
    
    const p3 = iP3 !== -1 && rows[i][iP3] ? { peran: rows[i][iP3], kelas: rows[i][iK3], tarif: parseInt(rows[i][iT3]) || 0 } : { peran: '', tarif: 0 };
    const p4 = iP4 !== -1 && rows[i][iP4] ? { peran: rows[i][iP4], kelas: rows[i][iK4], tarif: parseInt(rows[i][iT4]) || 0 } : { peran: '', tarif: 0 };

    const pg = { untuk: rows[i][iPu], peran: rows[i][iPp], kelas: rows[i][iPk], tarif: parseInt(rows[i][iPt]) || 0 };
    
    const iPu2 = h.indexOf('pengganti_2_untuk'), iPp2 = h.indexOf('pengganti_2_peran'), iPk2 = h.indexOf('pengganti_2_kelas'), iPt2 = h.indexOf('pengganti_2_tarif');
    const pg2 = (iPu2 !== -1 && rows[i][iPu2]) ? { untuk: rows[i][iPu2], peran: rows[i][iPp2], kelas: rows[i][iPk2], tarif: parseInt(rows[i][iPt2]) || 0 } : { untuk: '', peran: '', tarif: 0 };

    const rowFee = p1.tarif + p2.tarif + p3.tarif + p4.tarif + pg.tarif + pg2.tarif;
    totalFee += rowFee;
    const addP = function(peran, tarif) {
      if (!peran) return;
      if (!perPosisi[peran]) perPosisi[peran] = { peran: peran, count: 0, total: 0 };
      perPosisi[peran].count++;
      perPosisi[peran].total += tarif;
    };
    addP(p1.peran, p1.tarif);
    addP(p2.peran, p2.tarif);
    addP(p3.peran, p3.tarif);
    addP(p4.peran, p4.tarif);
    if (pg.peran) addP('Guru Pengganti (' + pg.peran + ')', pg.tarif);
    if (pg2.peran) addP('Guru Pengganti 2 (' + pg2.peran + ')', pg2.tarif);
    sesiDetail.push({
      date: rd, sesi: rows[i][iS],
      posisi_1: p1.peran ? p1 : null,
      posisi_2: p2.peran ? p2 : null,
      pengganti: pg.peran ? pg : null,
      pengganti_2: pg2.peran ? pg2 : null,
      total: rowFee
    });
  }
  return { sukses: true, totalSesi: totalSesi, totalFee: totalFee, perPosisi: perPosisi, sesiDetail: sesiDetail };
}

function getAllAppState(payload) {
  const fetchAll = payload.fetchAll || false;
  const role = (payload.role || '').toLowerCase();
  const names = payload.names || [];
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const limitDate = new Date();
  limitDate.setMonth(limitDate.getMonth() - 2);

  function fetchData(sheetName, isFiltered, filterCol, allowedVals, forceAll) {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) return [];
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];
    const h = data[0];
    const result = [];
    const idI = h.indexOf('record_id');
    const dI = h.indexOf('date');
    const fI = h.indexOf(filterCol);
    const tI = h.indexOf('type');
    for (let i = 1; i < data.length; i++) {
      const rawD = data[i][dI];
      const rowType = tI !== -1 ? data[i][tI] : '';
      // Baris master santri (type kosong + identitas unit/kelas) wajib selalu ikut
      // agar daftar absensi tidak kehilangan murid hanya karena tanggal baris lama.
      const isStudentMaster = !rowType.toString().trim() &&
        String(data[i][h.indexOf('child_name')] || '').trim() &&
        String(data[i][h.indexOf('unit')] || '').trim() &&
        String(data[i][h.indexOf('kelas')] || '').trim();
      const isMaster = rowType.toString().includes('Master') ||
        rowType.toString().includes('Aturan Poin') || !!isStudentMaster;
      const rowD = (rawD instanceof Date) ? rawD : new Date(rawD);
      if (!fetchAll && !forceAll && !isMaster && rawD && rowD < limitDate) continue;
      const hasLinkedStudentIds = filterCol === 'child_name' && String(payload.student_ids || '').trim();
      if (isFiltered && fI !== -1 && (allowedVals.length > 0 || hasLinkedStudentIds)) {
        const isStudentNameFilter = filterCol === 'child_name';
        const allowedStudentIds = isStudentNameFilter
          ? String(payload.student_ids || '').split(',').map(function(id) { return id.trim(); }).filter(Boolean)
          : [];
        const studentIdIndex = isStudentNameFilter ? h.indexOf('student_id') : -1;
        let match = false;
        if (isStudentNameFilter && allowedStudentIds.length && studentIdIndex !== -1 && data[i][studentIdIndex]) {
          match = allowedStudentIds.indexOf(String(data[i][studentIdIndex]).trim()) !== -1;
        } else {
          const cv = isStudentNameFilter
            ? normalizeStudentName(data[i][fI])
            : (data[i][fI] || '').toString().trim().toLowerCase();
          for (let k = 0; k < allowedVals.length; k++) {
            const allowed = isStudentNameFilter
              ? normalizeStudentName(allowedVals[k])
              : String(allowedVals[k] || '').trim().toLowerCase();
            if (allowed === cv) { match = true; break; }
          }
        }
        if (!match) continue;
      }
      const obj = {};
      for (let j = 0; j < h.length; j++) {
        let v = data[i][j];
        if (v instanceof Date) v = v.toISOString();
        obj[h[j]] = v;
      }
      if (!obj.record_id) {
        obj.record_id = 'ID_' + new Date().getTime() + '_' + i + Math.floor(Math.random() * 1000);
        if (idI !== -1) sheet.getRange(i + 1, idI + 1).setValue(obj.record_id);
      }
      obj.__backendId = obj.record_id;
      result.push(obj);
    }
    return result;
  }

  function fetchSimple(sheetName) {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) return [];
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];
    const h = data[0];
    const out = [];
    for (let i = 1; i < data.length; i++) {
      const obj = {};
      for (let j = 0; j < h.length; j++) {
        let v = data[i][j];
        if (v instanceof Date) {
          // Kirim tanggal absensi sebagai tanggal lokal Sheet, bukan ISO UTC.
          v = sheetName === 'AbsensiGuru' && h[j] === 'date'
            ? Utilities.formatDate(v, ss.getSpreadsheetTimeZone() || 'Asia/Jakarta', 'yyyy-MM-dd')
            : v.toISOString();
        }
        obj[h[j]] = v;
      }
      obj.__backendId = obj.record_id;
      out.push(obj);
    }
    return out;
  }

  const res = {};
  res.data = fetchData('Data', false, null, null, false);
  res.masterKategori = fetchSimple('MasterKategori');
  res.fotoSantri = fetchSimple('FotoSantri');
  res.pencapaian = fetchSimple('Pencapaian');

  if (role === 'bendahara') {
    res.keuSantri = fetchData('KeuanganSantri', false, null, null, true);
    res.bukuKas = fetchData('BukuKas', false, null, null, true);
    res.absensiGuru = fetchSimple('AbsensiGuru');
    res.logAktivitas = fetchSimple('LogAktivitas').slice(-100);
    const akunSheet = ss.getSheetByName('Akun');
    const kontakWali = {};
    if (akunSheet) {
      const akunData = akunSheet.getDataRange().getValues();
      for (let i = 1; i < akunData.length; i++) {
        if (akunData[i][2].toString().toLowerCase() === 'wali') {
          const arrNames = akunData[i][3].toString().split(',');
          const noHp = akunData[i][4] ? akunData[i][4].toString().trim() : '';
          arrNames.forEach(function(n) {
            const cName = n.trim();
            if (cName) {
              const normalized = normalizeStudentName(cName);
              kontakWali[normalized] = noHp;
            }
          });
        }
      }
    }
    res.kontakWali = kontakWali;
  } else if (role === 'wali') {
    res.keuSantri = fetchData('KeuanganSantri', true, 'child_name', names, true);
    res.bukuKas = [];
    res.absensiGuru = [];
    res.kontakWali = {};
  } else if (role === 'guru') {
    res.keuSantri = [];
    res.bukuKas = [];
    const gName = normalizeTeacherIdentityV55(payload.guru || '');
    const gId = String(payload.guru_id || '').trim();
    res.absensiGuru = fetchSimple('AbsensiGuru').filter(function(a) {
      var rowId = String(a.guru_id || '').trim();
      if (gId && rowId) return rowId === gId;
      return normalizeTeacherIdentityV55(a.guru || '') === gName;
    });
    res.kontakWali = {};
  } else {
    res.keuSantri = [];
    res.bukuKas = [];
    res.absensiGuru = [];
    res.kontakWali = {};
  }
  return res;
}

function saveSheetData(sheetName, record) {
  checkAndInitSheets();
  const errors = validateRecord(sheetName, record);
  if (errors.length > 0) return { error: 'VALIDASI', messages: errors };

  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return false;
  record = identityAttachIdsV56(sheetName, record, identityBuildLookupMapsV56(ss));

  if (sheetName === 'Data' && record.type === 'Absensi' && record.child_name && record.date) {
    const today = record.date.split('T')[0];
    const data = sheet.getDataRange().getValues();
    const headers = data[0];
    const iChild = headers.indexOf('child_name');
    const iDate = headers.indexOf('date');
    const iType = headers.indexOf('type');
    const iRecordId = headers.indexOf('record_id');
    const iAttendance = headers.indexOf('attendance_status');
    for (let i = 1; i < data.length; i++) {
      const rowType = (data[i][iType] || '').toString();
      if (rowType !== 'Absensi') continue;
      const rowChild = (data[i][iChild] || '').toString().trim();
      if (rowChild !== record.child_name.trim()) continue;
      const rowDate = data[i][iDate];
      const rowDateStr = (rowDate instanceof Date) ? rowDate.toISOString().split('T')[0] : rowDate.toString().split('T')[0];
      if (rowDateStr === today) {
        return {
          error: 'DUPLIKAT_ABSENSI',
          message: 'Absen ' + record.child_name + ' tanggal ' + today + ' sudah ada (status: ' + (data[i][iAttendance] || '-') + ').',
          existing_record_id: data[i][iRecordId]
        };
      }
    }
  }

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  if (!record.record_id) record.record_id = 'ID_' + new Date().getTime() + '_' + Math.floor(Math.random() * 10000);
  sheet.appendRow(headers.map(function(h) { return record[h] !== undefined ? record[h] : ''; }));
  return record.record_id;
}

function saveBatchData(sheetName, records) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return { sukses: false, error: 'Sheet tidak ditemukan' };
  if (!records || records.length === 0) return { sukses: false, error: 'Tidak ada data' };

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const identityMaps = identityBuildLookupMapsV56(ss);
  const rows = [];
  const results = [];

  let existingData = null;
  let iChild = -1, iDate = -1, iType = -1, iAttendance = -1;
  if (sheetName === 'Data') {
    existingData = sheet.getDataRange().getValues();
    iChild = headers.indexOf('child_name');
    iDate = headers.indexOf('date');
    iType = headers.indexOf('type');
    iAttendance = headers.indexOf('attendance_status');
  }

  records.forEach(function(record, idx) {
    record = identityAttachIdsV56(sheetName, record, identityMaps);
    const errors = validateRecord(sheetName, record);
    if (errors.length > 0) {
      results.push({ ok: false, error: 'VALIDASI', messages: errors, name: record.child_name, index: idx });
      return;
    }

    if (sheetName === 'Data' && record.type === 'Absensi' && record.child_name && record.date && existingData) {
      const today = record.date.split('T')[0];
      const childName = record.child_name.trim();
      let dup = false;
      for (let i = 1; i < existingData.length; i++) {
        const rt = (existingData[i][iType] || '').toString();
        if (rt !== 'Absensi') continue;
        const rc = (existingData[i][iChild] || '').toString().trim();
        if (rc !== childName) continue;
        const rd = existingData[i][iDate];
        const rdStr = (rd instanceof Date) ? rd.toISOString().split('T')[0] : rd.toString().split('T')[0];
        if (rdStr === today) { dup = true; break; }
      }
      if (dup) {
        results.push({ ok: false, error: 'DUPLIKAT_ABSENSI', name: record.child_name, index: idx });
        return;
      }
    }

    if (!record.record_id) record.record_id = 'ID_' + Date.now() + '_' + idx + '_' + Math.floor(Math.random() * 10000);
    rows.push(headers.map(function(h) { return record[h] !== undefined ? record[h] : ''; }));
    results.push({ ok: true, record_id: record.record_id, name: record.child_name, index: idx });
  });

  if (rows.length > 0) {
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, rows.length, headers.length).setValues(rows);
  }

  return { sukses: true, results: results, saved: rows.length };
}

function updateSheetData(sheetName, record) {
  const errors = validateRecord(sheetName, record);
  if (errors.length > 0) return { error: 'VALIDASI', messages: errors };
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return false;
  record = identityAttachIdsV56(sheetName, record, identityBuildLookupMapsV56(ss));
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const targetId = record.record_id || record.__backendId;
  const idI = headers.indexOf('record_id');
  if (idI === -1) return false;
  const ids = sheet.getRange(2, idI + 1, Math.max(1, sheet.getLastRow() - 1), 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (ids[i][0] === targetId) {
      if (sheetName === 'KeuanganSantri' || sheetName === 'BukuKas') {
        const oldRow = sheet.getRange(i + 2, 1, 1, headers.length).getValues()[0];
        const oldObj = {};
        headers.forEach(function(h, j) { oldObj[h] = oldRow[j]; });
        writeAudit(record.input_by || 'unknown', 'UPDATE', sheetName, targetId, oldObj, record);
      }
      sheet.getRange(i + 2, 1, 1, headers.length).setValues([headers.map(function(h) { return record[h] !== undefined ? record[h] : ''; })]);
      return true;
    }
  }
  return false;
}

function deleteSheetData(sheetName, record) {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return false;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const targetId = record.record_id || record.__backendId;
  const idI = headers.indexOf('record_id');
  if (idI === -1) return false;
  const ids = sheet.getRange(2, idI + 1, Math.max(1, sheet.getLastRow() - 1), 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (ids[i][0] === targetId) {
      if (sheetName === 'KeuanganSantri' || sheetName === 'BukuKas') {
        const oldRow = sheet.getRange(i + 2, 1, 1, headers.length).getValues()[0];
        const oldObj = {};
        headers.forEach(function(h, j) { oldObj[h] = oldRow[j]; });
        writeAudit(record.deleted_by || 'unknown', 'DELETE', sheetName, targetId, oldObj, null);
      }
      sheet.deleteRow(i + 2);
      return true;
    }
  }
  return false;
}

function uploadFoto(payload) {
  try {
    const fileName = payload.fileName;
    const base64 = payload.base64;
    const folderName = payload.folderName;
    const childName = payload.childName;
    const caption = payload.caption;
    const jenis = payload.jenis;

    const rootName = 'RQ_AnNuur_Foto';
    let rf = DriveApp.getFoldersByName(rootName);
    let rootFolder = rf.hasNext() ? rf.next() : DriveApp.createFolder(rootName);
    let sf = rootFolder.getFoldersByName(folderName || 'Umum');
    let subFolder = sf.hasNext() ? sf.next() : rootFolder.createFolder(folderName || 'Umum');

    const blob = Utilities.newBlob(Utilities.base64Decode(base64), 'image/jpeg', fileName);
    const file = subFolder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

    const fileId = file.getId();
    const thumbUrl = 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w400';

    const ss = SpreadsheetApp.openByUrl(SHEET_URL);
    if (jenis === 'pencapaian') {
      const sheet = ss.getSheetByName('Pencapaian');
      const id = 'PC_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
      sheet.appendRow([id, childName, new Date().toISOString(), 'foto', caption || '', fileId, thumbUrl, caption || '']);
      return { sukses: true, url: thumbUrl, driveId: fileId };
    } else {
      const sheet = ss.getSheetByName('FotoSantri');
      const id = 'FT_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
      const data = sheet.getDataRange().getValues();
      const h = data[0];
      const nIdx = h.indexOf('child_name');
      for (let i = data.length - 1; i >= 1; i--) {
        if (data[i][nIdx] === childName) sheet.deleteRow(i + 1);
      }
      sheet.appendRow([id, childName, fileId, thumbUrl, new Date().toISOString()]);
      return { sukses: true, url: thumbUrl, driveId: fileId };
    }
  } catch (err) {
    return { sukses: false, error: err.toString() };
  }
}

function logAktivitas(payload) {
  try {
    const ss = SpreadsheetApp.openByUrl(SHEET_URL);
    const sheet = ss.getSheetByName('LogAktivitas');
    if (!sheet) return { ok: false };
    const id = 'LOG_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    sheet.appendRow([id, new Date().toISOString(), payload.user || '', payload.aksi || '', payload.sheet || '', payload.detail || '']);
    return { ok: true };
  } catch (err) {
    return { ok: false };
  }
}
function cleanupDuplikatAbsenGuru() {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return 'Tidak ada data';
  const headers = data[0];
  const iDate = headers.indexOf('date');
  const iGuru = headers.indexOf('guru');
  const iSesi = headers.indexOf('sesi');
  const iRecId = headers.indexOf('record_id');

  const seen = {};
  const rowsToDelete = [];

  for (let i = 1; i < data.length; i++) {
    const rawDate = data[i][iDate];
    const dateStr = (rawDate instanceof Date) ? rawDate.toISOString().split('T')[0] : rawDate.toString().split('T')[0];
    const guru = (data[i][iGuru] || '').toString().toLowerCase().trim();
    const sesi = (data[i][iSesi] || '').toString().trim();
    const key = dateStr + '|' + guru + '|' + sesi;
    if (seen[key]) {
      rowsToDelete.push(i + 1);
    } else {
      seen[key] = data[i][iRecId];
    }
  }

  rowsToDelete.sort(function(a, b) { return b - a; });
  rowsToDelete.forEach(function(rowNum) { sheet.deleteRow(rowNum); });
  return 'Dihapus ' + rowsToDelete.length + ' baris duplikat dari AbsensiGuru';
}

/* ==========================================================
   SECURITY LAYER v5.5 — DIGABUNG DARI backend/SecurityLayerV55.gs
   Tidak perlu membuat file SecurityLayerV55.gs terpisah.
   ========================================================== */

/*
 * RQ AN-NUUR — SECURITY LAYER v5.5
 *
 * File tambahan untuk project Google Apps Script yang sudah memiliki
 * Code.gs v5.4. Setelah file ini ditambahkan, arahkan doGet/doPost di
 * Code.gs ke secureHandleRequestV55().
 *
 * Tidak membuat akun bawaan. Password teks lama di-hash otomatis saat
 * login berhasil. Sesi berlaku maksimum 1 jam.
 */

function securityJsonV55(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

function securityNormalizeNameV55(value) {
  if (!value) return '';
  var s = String(value).normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  var words = s ? s.split(' ') : [];
  if (words[0] === 'm') words[0] = 'muhammad';
  return words.join(' ');
}

function securityAccountSheetV55() {
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var sheet = ss.getSheetByName('Akun');
  if (!sheet) {
    sheet = ss.insertSheet('Akun');
    sheet.appendRow(['Username', 'Password', 'Role', 'Nama_Terkait', 'Nomor_WA']);
  }
  return sheet;
}

function securityHeaderMapV55(headers) {
  var map = {};
  headers.forEach(function (h, i) {
    map[String(h || '').trim().toLowerCase()] = i;
  });
  return map;
}

var SECURITY_ALLOWED_ROLES_V55 = ['bendahara', 'guru', 'wali'];

function securityNormalizeRoleV55(value) {
  var role = String(value || '').trim().toLowerCase();
  return SECURITY_ALLOWED_ROLES_V55.indexOf(role) > -1 ? role : '';
}

function securityAccountByUsernameV55(username) {
  var sheet = securityAccountSheetV55();
  var data = sheet.getDataRange().getValues();
  if (data.length <= 1) return null;
  var headers = securityHeaderMapV55(data[0]);
  var iUser = headers.username;
  var iRole = headers.role;
  var iName = headers.nama_terkait;
  if (iUser === undefined || iRole === undefined) {
    throw new Error('Kolom Username/Role pada sheet Akun tidak ditemukan.');
  }
  var target = String(username || '').trim().toLowerCase();
  for (var i = 1; i < data.length; i++) {
    var current = String(data[i][iUser] || '').trim();
    if (current.toLowerCase() !== target) continue;
    return {
      row: i + 1,
      username: current,
      role: securityNormalizeRoleV55(data[i][iRole]),
      nama_terkait: iName === undefined ? '' : String(data[i][iName] || '').trim(),
      guru_id: headers.guru_id === undefined ? '' : String(data[i][headers.guru_id] || '').trim(),
      student_ids: headers.student_ids === undefined ? '' : String(data[i][headers.student_ids] || '').trim(),
      headers: headers,
      sheet: sheet
    };
  }
  return null;
}

function securityPasswordPepperV55() {
  var props = PropertiesService.getScriptProperties();
  var pepper = props.getProperty('RQ_PASSWORD_PEPPER_V55');
  if (!pepper) {
    pepper = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('RQ_PASSWORD_PEPPER_V55', pepper);
  }
  return pepper;
}

function securityHexV55(bytes) {
  return bytes.map(function (b) {
    return ('0' + (b & 0xFF).toString(16)).slice(-2);
  }).join('');
}

var SECURITY_PBKDF2_ITERATIONS_V55 = 10000;

function securityLegacyPasswordDigestV55(password, salt) {
  var message = String(salt) + '|' + String(password);
  var digest = Utilities.computeHmacSha256Signature(message, securityPasswordPepperV55());
  return securityHexV55(digest);
}

function securityPasswordDigestV55(password, salt, iterations) {
  var rounds = Number(iterations) || SECURITY_PBKDF2_ITERATIONS_V55;
  if (!Number.isInteger(rounds) || rounds < 10000 || rounds > 50000) {
    throw new Error('Jumlah iterasi password tidak valid.');
  }

  // PBKDF2-HMAC-SHA256, satu blok output 32-byte (INT32_BE(1)).
  // Utilities menerima Byte[] untuk nilai dan kunci HMAC.
  var keyBytes = Utilities.newBlob(String(password) + '|' + securityPasswordPepperV55()).getBytes();
  var saltBlock = Utilities.newBlob(String(salt)).getBytes().concat([0, 0, 0, 1]);
  var u = Utilities.computeHmacSha256Signature(saltBlock, keyBytes);
  var t = u.slice();

  for (var i = 1; i < rounds; i++) {
    u = Utilities.computeHmacSha256Signature(u, keyBytes);
    for (var j = 0; j < t.length; j++) {
      t[j] = (t[j] & 0xFF) ^ (u[j] & 0xFF);
    }
  }
  return securityHexV55(t);
}

function securityHashPasswordV55(password) {
  var salt = Utilities.getUuid().replace(/-/g, '');
  var rounds = SECURITY_PBKDF2_ITERATIONS_V55;
  var sep = String.fromCharCode(36);
  return ['V55PBKDF2', rounds, salt, securityPasswordDigestV55(password, salt, rounds)].join(sep);
}

function securityConstantTimeEqualV55(a, b) {
  a = String(a || '');
  b = String(b || '');
  var diff = a.length ^ b.length;
  var max = Math.max(a.length, b.length);
  for (var i = 0; i < max; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function securityVerifyPasswordV55(stored, supplied) {
  stored = String(stored == null ? '' : stored);
  supplied = String(supplied == null ? '' : supplied);
  if (!stored || !supplied) return { valid: false, needsUpgrade: false };
  var parts = stored.split(String.fromCharCode(36));
  if (parts.length === 4 && parts[0] === 'V55PBKDF2') {
    var rounds = Number(parts[1]);
    if (!Number.isInteger(rounds) || rounds < 10000 || rounds > 50000 || !/^[a-fA-F0-9]{32}$/.test(parts[2])) {
      return { valid: false, needsUpgrade: false };
    }
    return {
      valid: securityConstantTimeEqualV55(securityPasswordDigestV55(supplied, parts[2], rounds), parts[3]),
      needsUpgrade: false
    };
  }
  // Kompatibilitas untuk hash HMAC sementara yang dibuat versi awal v5.5.
  if (parts.length === 3 && parts[0] === 'V55') {
    return {
      valid: securityConstantTimeEqualV55(securityLegacyPasswordDigestV55(supplied, parts[1]), parts[2]),
      needsUpgrade: true
    };
  }
  // Password teks lama hanya diterima sekali dan langsung di-upgrade saat login sukses.
  return { valid: securityConstantTimeEqualV55(stored, supplied), needsUpgrade: true };
}

function securityCreateSessionV55(account) {
  var token = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperty('sess_' + token, JSON.stringify({
    username: account.username,
    created: Date.now()
  }));
  return token;
}

function securityDestroySessionV55(token) {
  if (token) PropertiesService.getScriptProperties().deleteProperty('sess_' + token);
}

function securityValidateSessionV55(token) {
  if (!token) return null;
  var props = PropertiesService.getScriptProperties();
  var key = 'sess_' + token;
  var raw = props.getProperty(key);
  if (!raw) return null;

  var saved;
  try {
    saved = JSON.parse(raw);
  } catch (err) {
    props.deleteProperty(key);
    return null;
  }

  var ttlMs = (typeof SESSION_TTL === 'number' && SESSION_TTL > 0 ? SESSION_TTL : 3600) * 1000;
  if (!saved.created || Date.now() - Number(saved.created) > ttlMs) {
    props.deleteProperty(key);
    return null;
  }

  // Peran dan nama selalu dibaca ulang dari Akun, bukan dipercaya dari browser
  // atau dari isi token lama.
  var account = securityAccountByUsernameV55(saved.username);
  if (!account || SECURITY_ALLOWED_ROLES_V55.indexOf(account.role) === -1) {
    props.deleteProperty(key);
    return null;
  }
  return {
    username: account.username,
    role: account.role,
    nama_terkait: account.nama_terkait || '',
    guru_id: account.guru_id || '',
    student_ids: account.student_ids || '',
    created: Number(saved.created)
  };
}

function securityLoginV55(username, password) {
  var account = securityAccountByUsernameV55(username);
  if (!account) {
    return { sukses: false, pesan: 'Username atau password salah.' };
  }
  if (SECURITY_ALLOWED_ROLES_V55.indexOf(account.role) === -1) {
    return { sukses: false, pesan: 'Peran akun tidak valid. Hubungi administrator.' };
  }

  var passwordIndex = account.headers.password;
  if (passwordIndex === undefined) {
    return { sukses: false, pesan: 'Kolom Password tidak ditemukan pada sheet Akun.' };
  }
  var stored = account.sheet.getRange(account.row, passwordIndex + 1).getValue();
  var verified = securityVerifyPasswordV55(stored, password);
  if (!verified.valid) return { sukses: false, pesan: 'Username atau password salah.' };

  if (verified.needsUpgrade) {
    account.sheet.getRange(account.row, passwordIndex + 1).setValue(securityHashPasswordV55(password));
  }

  var token = securityCreateSessionV55(account);
  return {
    sukses: true,
    username: account.username,
    role: account.role,
    nama_terkait: account.nama_terkait,
    guru_id: account.guru_id || '',
    student_ids: account.student_ids || '',
    token: token
  };
}

function securityRequireRoleV55(session, roles) {
  return !!session && roles.indexOf(session.role) > -1;
}

function securityRoleErrorV55() {
  return { error: 'FORBIDDEN', message: 'Akun Anda tidak memiliki izin untuk tindakan ini.' };
}

function securityNormalizeChildrenV55(value) {
  return String(value || '').split(',')
    .map(function (name) { return securityNormalizeNameV55(name); })
    .filter(Boolean);
}

function securityAllowedSheetsV55(action, sheetName, role) {
  var financeRoles = ['bendahara'];
  var teachingRoles = ['bendahara', 'guru'];
  if (sheetName === 'Data' || sheetName === 'AbsensiGuru') {
    return teachingRoles.indexOf(role) > -1;
  }
  if (['KeuanganSantri', 'BukuKas', 'RekapGaji', 'MasterKategori', 'FotoSantri', 'Pencapaian'].indexOf(sheetName) > -1) {
    return financeRoles.indexOf(role) > -1;
  }
  // Tidak ada endpoint umum untuk mengubah Akun, LogAktivitas, atau AuditKeuangan.
  return false;
}

function securityTeacherCanWriteDataV55(record) {
  var allowedTypes = [
    'Setoran Jilid', 'Setoran Jilid & Tilawah', 'Setoran Hafalan',
    'Setoran Buku', 'Setoran Doa', 'Setoran Hadits', 'Bimbel',
    'Poin', 'Absensi'
  ];
  return !!record && allowedTypes.indexOf(String(record.type || '').trim()) > -1;
}

function securityNormalizeTeacherIdentityV56(value) {
  var normalized = securityNormalizeNameV55(value);
  var base = normalized
    .replace(/^(?:ustadzah|ustadz)\s+/, '')
    .replace(/(?:\s+(?:(?:s|m)\s*(?:pd|ag|kim|kom|si|sos|e|m|th|hum|h|psi|t)(?:\s+i)?|amd))+$/g, '')
    .trim();
  return (base === 'sifa fauziah' || base === 'sifa fauziah dwi dara')
    ? 'sifa fauziah'
    : normalized;
}

function securityTeacherIdentityMatchesV56(rowGuruId, rowGuruName, session) {
  var accountId = String(session && session.guru_id || '').trim();
  var recordId = String(rowGuruId || '').trim();
  if (accountId && recordId) return accountId === recordId;
  return securityNormalizeTeacherIdentityV56(rowGuruName) === securityNormalizeTeacherIdentityV56(session && session.nama_terkait);
}

function securityStudentIdentityMatchesV56(rowStudentId, rowStudentName, record) {
  var targetId = String(record && record.student_id || '').trim();
  var savedId = String(rowStudentId || '').trim();
  if (targetId && savedId) return targetId === savedId;
  return securityNormalizeNameV55(rowStudentName) === securityNormalizeNameV55(record && record.child_name);
}

function securityTeacherOwnsClassV55(record, session) {
  if (!record || !record.unit || !record.kelas || (!session.nama_terkait && !session.guru_id)) return false;
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iGuru = headers.guru, iGuruId = headers.guru_id, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iGuru, iUnit, iKelas].some(function (i) { return i === undefined; })) return false;
  for (var i = 1; i < rows.length; i++) {
    var type = String(rows[i][iType] || '').trim();
    if (type) continue;
    if (!securityTeacherIdentityMatchesV56(iGuruId === undefined ? '' : rows[i][iGuruId], rows[i][iGuru], session)) continue;
    if (String(rows[i][iUnit] || '').trim() !== String(record.unit || '').trim()) continue;
    if (String(rows[i][iKelas] || '').trim() !== String(record.kelas || '').trim()) continue;
    return true;
  }
  return false;
}

function securityTeacherOwnsStudentRecordV55(record, session) {
  if (!record || !session || (!session.nama_terkait && !session.guru_id)) return false;
  if (String(record.type || '').trim() === 'Absensi' &&
      String(record.attendance_type || '') === 'guru' &&
      !record.child_name) {
    return securityTeacherIdentityMatchesV56(record.guru_id, record.guru, session);
  }
  if (!record.child_name || !securityTeacherOwnsClassV55(record, session)) return false;

  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iChild = headers.child_name, iStudentId = headers.student_id, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iChild, iUnit, iKelas].some(function (i) { return i === undefined; })) return false;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][iType] || '').trim()) continue;
    if (!securityStudentIdentityMatchesV56(iStudentId === undefined ? '' : rows[i][iStudentId], rows[i][iChild], record)) continue;
    if (String(rows[i][iUnit] || '').trim() !== String(record.unit || '').trim()) continue;
    if (String(rows[i][iKelas] || '').trim() !== String(record.kelas || '').trim()) continue;
    return true;
  }
  return false;
}

function securityTeacherAssignedClassesV55(session) {
  var classes = {};
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return classes;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iGuru = headers.guru, iGuruId = headers.guru_id, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iGuru, iUnit, iKelas].some(function (i) { return i === undefined; })) return classes;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][iType] || '').trim()) continue;
    if (!securityTeacherIdentityMatchesV56(iGuruId === undefined ? '' : rows[i][iGuruId], rows[i][iGuru], session)) continue;
    var unit = String(rows[i][iUnit] || '').trim();
    var kelas = String(rows[i][iKelas] || '').trim();
    if (unit && kelas) classes[unit + '|' + kelas] = true;
  }
  return classes;
}

function securityFilterTeacherDataV55(state, session) {
  var assigned = securityTeacherAssignedClassesV55(session);
  var allowedStudents = {};
  var allowedStudentIds = {};
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (sheet && sheet.getLastRow() > 1) {
    var rows = sheet.getDataRange().getValues();
    var headers = securityHeaderMapV55(rows[0]);
    var iType = headers.type, iChild = headers.child_name, iStudentId = headers.student_id, iUnit = headers.unit, iKelas = headers.kelas;
    if ([iType, iChild, iUnit, iKelas].every(function (i) { return i !== undefined; })) {
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][iType] || '').trim()) continue;
        var classKey = String(rows[i][iUnit] || '').trim() + '|' + String(rows[i][iKelas] || '').trim();
        var child = securityNormalizeNameV55(rows[i][iChild]);
        var studentId = iStudentId === undefined ? '' : String(rows[i][iStudentId] || '').trim();
        if (assigned[classKey] && studentId) allowedStudentIds[studentId] = true;
        else if (assigned[classKey] && child) allowedStudents[child] = true;
      }
    }
  }
  state.data = (state.data || []).filter(function (row) {
    var type = String(row.type || '').trim();
    if (type.indexOf('Master') === 0 || type === 'Aturan Poin') return true;
    if (type === '' && row.guru) {
      return securityTeacherIdentityMatchesV56(row.guru_id, row.guru, session);
    }
    if (!row.unit || !row.kelas) return false;
    return !!assigned[String(row.unit).trim() + '|' + String(row.kelas).trim()];
  });
  state.fotoSantri = (state.fotoSantri || []).filter(function (row) {
    var id = String(row.student_id || '').trim();
    return id ? !!allowedStudentIds[id] : !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  state.pencapaian = (state.pencapaian || []).filter(function (row) {
    var id = String(row.student_id || '').trim();
    return id ? !!allowedStudentIds[id] : !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  return state;
}

function securityTeacherOwnsExistingRecordV55(sheetName, record, session) {
  if (!record || !session || (!session.nama_terkait && !session.guru_id)) return false;
  var targetId = String(record.record_id || record.__backendId || '');
  if (!targetId) return false;
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var idIndex = headers.record_id;
  if (idIndex === undefined) return false;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][idIndex] || '') !== targetId) continue;
    var saved = {};
    rows[0].forEach(function (h, j) { saved[String(h)] = rows[i][j]; });
    if (sheetName === 'AbsensiGuru') {
      return securityTeacherIdentityMatchesV56(saved.guru_id, saved.guru, session);
    }
    if (String(sheetName) !== 'Data') return false;
    return securityTeacherCanWriteDataV55(saved) &&
      securityTeacherOwnsStudentRecordV55(saved, session);
  }
  return false;
}

function securityTeacherSanitizeAttendanceRatesV55(record, session) {
  var copy = Object.assign({}, record || {});
  var positionCount = 0;
  var rates = {
    'Wali PAUDQU': 30000,
    'Pendamping PAUDQU': 20000,
    'TKQ': 20000,
    'TPQ': 20000,
    'RTQ': 20000,
    'Bimbel': 10000
  };
  var unitByRole = {
    'Wali PAUDQU': 'PAUDQU',
    'Pendamping PAUDQU': 'PAUDQU',
    'TKQ': 'TKQ',
    'TPQ': 'TPQ',
    'RTQ': 'RTQ',
    'Bimbel': 'Bimbel'
  };
  var assigned = securityTeacherAssignedClassesV55(session);

  function teacherAssignedToUnit(unit, kelas) {
    return Object.keys(assigned).some(function (key) {
      var parts = key.split('|');
      return parts[0] === unit && (!kelas || parts[1] === kelas);
    });
  }

  function teacherExists(name) {
    var wanted = securityNormalizeNameV55(name);
    if (!wanted) return false;
    var sheet = securityAccountSheetV55();
    var rows = sheet.getDataRange().getValues();
    if (rows.length <= 1) return false;
    var h = securityHeaderMapV55(rows[0]);
    if (h.role === undefined) return false;
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][h.role] || '').trim().toLowerCase() !== 'guru') continue;
      var linkedName = h.nama_terkait === undefined ? '' : String(rows[i][h.nama_terkait] || '').trim();
      var username = h.username === undefined ? '' : String(rows[i][h.username] || '').trim();
      if (securityNormalizeNameV55(linkedName || username) === wanted) return true;
    }
    return false;
  }

  function validateReplacementTarget(targetKey, role) {
    var target = String(copy[targetKey] || '').trim();
    if (!role) {
      if (target) throw new Error('Nama guru pengganti dikirim tanpa peran pengganti.');
      return;
    }
    if (!target || !teacherExists(target)) {
      throw new Error('Guru yang digantikan tidak ditemukan pada daftar akun Guru.');
    }
    if (securityNormalizeNameV55(target) === securityNormalizeNameV55(session.nama_terkait || session.username)) {
      throw new Error('Guru tidak dapat mencatat dirinya sendiri sebagai guru yang digantikan.');
    }
  }

  function validatePosition(roleKey, classKey, rateKey, studentCountKey, isReplacement) {
    var role = String(copy[roleKey] || '').trim();
    var suppliedRate = Number(copy[rateKey]) || 0;
    if (!role) {
      if (suppliedRate !== 0) throw new Error('Tarif dikirim tanpa peran yang sah.');
      copy[rateKey] = 0;
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(rates, role)) {
      throw new Error('Peran absensi tidak terdaftar: ' + role);
    }
    var expected = rates[role];
    if (!isReplacement) {
      positionCount++;
      var unit = unitByRole[role];
      if (role === 'Bimbel') {
        if (!teacherAssignedToUnit(unit, '')) throw new Error('Guru tidak ditugaskan pada unit Bimbel.');
      } else {
        var className = String(copy[classKey] || '').trim();
        if (['A', 'B', 'C'].indexOf(className) === -1) {
          throw new Error('Kelas untuk posisi ' + role + ' tidak valid.');
        }
        if (!teacherAssignedToUnit(unit, className)) {
          throw new Error('Posisi ' + role + ' ' + className + ' bukan kelas tugas akun Guru ini.');
        }
      }
    }
    if (!isReplacement && role === 'Bimbel') {
      var count = Number(copy[studentCountKey] || 1);
      if (!Number.isInteger(count) || count < 1 || count > 50) {
        throw new Error('Jumlah murid Bimbel harus 1 sampai 50.');
      }
      copy[studentCountKey] = count;
      expected = expected * count;
      copy[classKey] = '';
    }
    copy[rateKey] = expected;
  }

  for (var i = 1; i <= 4; i++) {
    validatePosition('posisi_' + i + '_peran', 'posisi_' + i + '_kelas',
      'posisi_' + i + '_tarif', 'posisi_' + i + '_murid', false);
  }
  if (positionCount > 2) throw new Error('Maksimal dua posisi utama per sesi.');
  var replacementRole1 = String(copy.pengganti_peran || '').trim();
  var replacementRole2 = String(copy.pengganti_2_peran || '').trim();
  validateReplacementTarget('pengganti_untuk', replacementRole1);
  validatePosition('pengganti_peran', 'pengganti_kelas', 'pengganti_tarif', 'pengganti_murid', true);
  validateReplacementTarget('pengganti_2_untuk', replacementRole2);
  validatePosition('pengganti_2_peran', 'pengganti_2_kelas', 'pengganti_2_tarif', 'pengganti_2_murid', true);
  return copy;
}
function securityPrepareDataRecordV55(sheetName, record, session) {
  var copy = Object.assign({}, record || {});
  if (sheetName === 'Data' && session.role === 'guru') {
    if (!securityTeacherCanWriteDataV55(copy)) return null;
    if (copy.type !== 'Absensi') copy.guru = session.nama_terkait || session.username;
    else if (copy.attendance_type === 'guru') copy.guru = session.nama_terkait || session.username;
    if (session.guru_id) copy.guru_id = session.guru_id;
  }
  if (['KeuanganSantri', 'BukuKas'].indexOf(sheetName) > -1) copy.input_by = session.username;
  return copy;
}

function securitySafeAppStateV55(payload, session) {
  var role = session.role;
  var children = securityNormalizeChildrenV55(session.nama_terkait);
  var linkedStudentIds = String(session.student_ids || '').split(',').map(function(id) { return id.trim(); }).filter(Boolean);
  var safePayload = Object.assign({}, payload, {
    role: role,
    names: role === 'wali' ? (children.length ? children : ['__NO_LINKED_STUDENT__']) : [],
    student_ids: role === 'wali' ? linkedStudentIds.join(',') : '',
    guru: role === 'guru' ? (session.nama_terkait || session.username) : '',
    guru_id: role === 'guru' ? String(session.guru_id || '') : ''
  });
  var state = getAllAppState(safePayload);

  if (role === 'wali') {
    var allowed = {}, allowedIds = {};
    children.forEach(function (name) { allowed[name] = true; });
    linkedStudentIds.forEach(function (id) { allowedIds[id] = true; });
    function isLinkedStudent(row) {
      var id = String(row.student_id || '').trim();
      if (id && linkedStudentIds.length) return !!allowedIds[id];
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    }
    state.data = (state.data || []).filter(isLinkedStudent);
    state.keuSantri = (state.keuSantri || []).filter(isLinkedStudent);
    state.fotoSantri = (state.fotoSantri || []).filter(isLinkedStudent);
    state.pencapaian = (state.pencapaian || []).filter(isLinkedStudent);
    state.bukuKas = [];
    state.absensiGuru = [];
    state.logAktivitas = [];
    state.kontakWali = {};
  }
  return state;
}

function secureHandleRequestV55(e, method) {
  try {
    var payload = {};
    if (e && e.postData && e.postData.contents) {
      payload = JSON.parse(e.postData.contents);
    } else if (e && e.parameter) {
      payload = e.parameter;
    }
    var action = String(payload.action || '');

    if (String(method || 'POST').toUpperCase() === 'GET' && action !== 'ping') {
      return securityJsonV55({ error: 'METHOD_NOT_ALLOWED', message: 'Gunakan POST untuk tindakan aplikasi.' });
    }

    if (action === 'ping') {
      return securityJsonV55({ ok: true, backendVersion: '5.5-secure', time: new Date().toISOString() });
    }
    if (action === 'login') {
      return securityJsonV55(securityLoginV55(payload.username, payload.password));
    }

    var session = securityValidateSessionV55(payload.token);
    if (!session) {
      return securityJsonV55({ error: 'SESSION_INVALID', message: 'Sesi tidak valid atau kedaluwarsa. Silakan login ulang.' });
    }

    var result;
    switch (action) {
      case 'logout':
        securityDestroySessionV55(payload.token);
        result = { sukses: true };
        break;

      case 'getAllAppState':
        result = securitySafeAppStateV55(payload, session);
        if (session.role === 'guru') result = securityFilterTeacherDataV55(result, session);
        break;

      case 'saveSheetData': {
        var sheetName = String(payload.sheetName || '');
        if (sheetName === 'AbsensiGuru' || !securityAllowedSheetsV55(action, sheetName, session.role)) return securityJsonV55(securityRoleErrorV55());
        var record = securityPrepareDataRecordV55(sheetName, payload.record, session);
        if (!record) return securityJsonV55(securityRoleErrorV55());
        if (session.role === 'guru' && sheetName === 'Data' && !securityTeacherOwnsStudentRecordV55(record, session)) return securityJsonV55(securityRoleErrorV55());
        result = saveSheetData(sheetName, record);
        break;
      }

      case 'saveBatch': {
        var batchSheet = String(payload.sheetName || '');
        if (batchSheet === 'AbsensiGuru' || !securityAllowedSheetsV55(action, batchSheet, session.role)) return securityJsonV55(securityRoleErrorV55());
        var inputRecords = Array.isArray(payload.records) ? payload.records : [];
        var preparedRecords = [];
        for (var b = 0; b < inputRecords.length; b++) {
          var prepared = securityPrepareDataRecordV55(batchSheet, inputRecords[b], session);
          if (!prepared) return securityJsonV55(securityRoleErrorV55());
          if (session.role === 'guru' && batchSheet === 'Data' && !securityTeacherOwnsStudentRecordV55(prepared, session)) return securityJsonV55(securityRoleErrorV55());
          preparedRecords.push(prepared);
        }
        result = saveBatchData(batchSheet, preparedRecords);
        break;
      }

      case 'updateSheetData': {
        var updateSheet = String(payload.sheetName || '');
        if (updateSheet === 'AbsensiGuru' || !securityAllowedSheetsV55(action, updateSheet, session.role)) return securityJsonV55(securityRoleErrorV55());
        if (session.role === 'guru' && !securityTeacherOwnsExistingRecordV55(updateSheet, payload.record, session)) {
          return securityJsonV55(securityRoleErrorV55());
        }
        var updateRecord = securityPrepareDataRecordV55(updateSheet, payload.record, session);
        if (!updateRecord) return securityJsonV55(securityRoleErrorV55());
        if (session.role === 'guru' && updateSheet === 'Data' && !securityTeacherOwnsStudentRecordV55(updateRecord, session)) return securityJsonV55(securityRoleErrorV55());
        result = updateSheetData(updateSheet, updateRecord);
        break;
      }

      case 'deleteSheetData': {
        var deleteSheet = String(payload.sheetName || '');
        if (!securityAllowedSheetsV55(action, deleteSheet, session.role)) return securityJsonV55(securityRoleErrorV55());
        if (session.role === 'guru' && !securityTeacherOwnsExistingRecordV55(deleteSheet, payload.record, session)) {
          return securityJsonV55(securityRoleErrorV55());
        }
        var deleteRecord = Object.assign({}, payload.record || {});
        if (['KeuanganSantri', 'BukuKas'].indexOf(deleteSheet) > -1) deleteRecord.deleted_by = session.username;
        result = deleteSheetData(deleteSheet, deleteRecord);
        break;
      }

      case 'uploadFoto':
        if (!securityRequireRoleV55(session, ['bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = uploadFoto(payload);
        break;

      case 'logAktivitas':
        if (!securityRequireRoleV55(session, ['bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        result = logAktivitas(Object.assign({}, payload, { user: session.username }));
        break;

      case 'simpanAbsenGuru': {
        if (!securityRequireRoleV55(session, ['bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var absenPayload = Object.assign({}, payload, { record: Object.assign({}, payload.record || {}) });
        if (session.role === 'guru') {
          absenPayload.record.guru = session.nama_terkait || session.username;
          delete absenPayload.record.force_override;
        }
        if (session.role === 'guru') {
          try { absenPayload.record = securityTeacherSanitizeAttendanceRatesV55(absenPayload.record, session); }
          catch (validationError) { return securityJsonV55({ error: 'ATTENDANCE_RATE_INVALID', message: validationError.message }); }
        }
        absenPayload.record.input_by = session.username;
        result = simpanAbsenGuru(absenPayload);
        break;
      }

      case 'updateAbsenGuru': {
        if (!securityRequireRoleV55(session, ['bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var updateAbsenPayload = Object.assign({}, payload, { record: Object.assign({}, payload.record || {}) });
        if (session.role === 'guru') {
          if (!securityTeacherOwnsExistingRecordV55('AbsensiGuru', updateAbsenPayload.record, session)) {
            return securityJsonV55(securityRoleErrorV55());
          }
          updateAbsenPayload.record.guru = session.nama_terkait || session.username;
          delete updateAbsenPayload.record.force_override;
        }
        if (session.role === 'guru') {
          try { updateAbsenPayload.record = securityTeacherSanitizeAttendanceRatesV55(updateAbsenPayload.record, session); }
          catch (validationError) { return securityJsonV55({ error: 'ATTENDANCE_RATE_INVALID', message: validationError.message }); }
        }
        updateAbsenPayload.record.input_by = session.username;
        result = updateAbsenGuru(updateAbsenPayload);
        break;
      }

      case 'getKalenderGuru': {
        if (!securityRequireRoleV55(session, ['bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var kalenderPayload = Object.assign({}, payload);
        if (session.role === 'guru') {
          kalenderPayload.guru = session.nama_terkait || session.username;
          kalenderPayload.guru_id = session.guru_id || '';
        }
        result = getKalenderGuru(kalenderPayload);
        break;
      }

      case 'getRekapGaji':
        if (!securityRequireRoleV55(session, ['bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = getRekapGaji(payload);
        break;

      case 'getAuditKeuangan':
        if (!securityRequireRoleV55(session, ['bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = getAuditKeuangan({ limit: Math.min(200, Math.max(1, Number(payload.limit) || 100)) });
        break;

      default:
        result = { error: 'UNKNOWN_ACTION', message: 'Tindakan tidak dikenal.' };
    }

    return securityJsonV55(result);
  } catch (err) {
    console.error('RQ An-Nuur backend v5.5:', err && err.stack ? err.stack : err);
    return securityJsonV55({
      error: 'BACKEND_ERROR',
      message: 'Terjadi kesalahan backend. Silakan coba lagi atau hubungi administrator.'
    });
  }
} + auditValue(row[field])] = true;
      });
      return Object.keys(seen).length > 1;
    });

    var detailRows = group.rows.map(function(row) {
      var populated = {};
      compareFields.forEach(function(field) {
        var value = row[field];
        if (value !== null && value !== undefined && String(value).trim() !== '') {
          populated[field] = auditValue(value);
        }
      });
      return {
        baris: row.__row,
        record_id: String(row.record_id || ''),
        kolomTerisi: populated
      };
    });

    var recordIds = uniqueValues(group.rows.map(function(row) { return row.record_id; }));
    var studentIds = uniqueValues(group.rows.map(function(row) { return row.student_id; }));
    var guruIds = uniqueValues(group.rows.map(function(row) { return row.guru_id; }));

    return {
      nama: group.names[0],
      variasiNama: group.names,
      kunciNormalisasi: group.key,
      konteks: group.contexts.sort(),
      jumlahBarisMaster: group.rows.length,
      jumlahRecordIdUnik: recordIds.length,
      jumlahStudentIdUnik: studentIds.length,
      studentIds: studentIds,
      guruIds: guruIds,
      kolomBerbedaSelainRecordId: differingFields,
      rincianBaris: detailRows
    };
  });

  var nextOffset = start + details.length < candidates.length
    ? start + details.length
    : null;

  var result = {
    ok: true,
    mode: 'READ_ONLY_AUDIT',
    catatan: 'Kesamaan nama bukan bukti orang yang sama. Periksa konteks dan kolom berbeda; lokasi GPS sengaja tidak ditampilkan.',
    totalIdentitasBerulang: candidates.length,
    totalBarisDalamIdentitasBerulang: totalBaris,
    offset: start,
    limit: pageSize,
    jumlahDitampilkan: details.length,
    nextOffset: nextOffset,
    data: details
  };

  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

// Jalankan HANYA setelah hasil preview diperiksa dan disetujui.
// Fungsi ini hanya mengisi ID kosong; tidak menimpa ID yang sudah ada
// dan tidak menghapus baris. Tidak dipanggil otomatis oleh aplikasi.
function applyIdentityMigrationV56(confirmation) {
  if (String(confirmation || '') !== 'SETUJUI_MIGRASI_IDENTITAS_V56') {
    return { ok: false, error: 'KONFIRMASI_DIBUTUHKAN', message: 'Gunakan token SETUJUI_MIGRASI_IDENTITAS_V56 setelah memeriksa preview.' };
  }

  checkAndInitSheets();
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var preview = previewIdentityMigrationV56();
  var now = new Date();
  var conflicts = [];

  var existingStudents = identityReadRowsV56(ss, 'MasterSantri');
  var studentIds = {};
  existingStudents.forEach(function(r) {
    var key = identityNormalizeStudentKeyV56(r.nama, r.unit, r.kelas);
    var id = String(r.student_id || '').trim();
    if (!key || !id) return;
    if (Object.prototype.hasOwnProperty.call(studentIds, key) && studentIds[key] !== id) studentIds[key] = '__CONFLICT__';
    else if (!Object.prototype.hasOwnProperty.call(studentIds, key)) studentIds[key] = id;
  });
  var studentSheet = ss.getSheetByName('MasterSantri');
  var newStudentRows = [];
  preview.students.forEach(function(item) {
    if (item.ambiguous) {
      conflicts.push({ type: 'student', key: item.key, reason: 'Nama santri muncul pada lebih dari satu kombinasi unit/kelas; perlu verifikasi agar tidak salah menggabungkan orang' });
      return;
    }
    if (Object.prototype.hasOwnProperty.call(studentIds, item.key)) {
      if (studentIds[item.key] === '__CONFLICT__') conflicts.push({ type: 'student', key: item.key, reason: 'Beberapa student_id berbeda untuk identitas yang sama' });
      return;
    }
    var id = 'STU_' + Utilities.getUuid().replace(/-/g, '');
    studentIds[item.key] = id;
    newStudentRows.push({ student_id: id, nama: item.name, unit: item.unit, kelas: item.kelas, status: item.active ? 'aktif' : 'arsip', contexts_json: JSON.stringify(item.contexts), created_at: now, updated_at: now });
  });
  if (newStudentRows.length) {
    var studentHeaders = studentSheet.getRange(1, 1, 1, studentSheet.getLastColumn()).getValues()[0].map(function(h) { return String(h || '').trim(); });
    var studentValues = newStudentRows.map(function(item) { return studentHeaders.map(function(h) { return item[h] !== undefined ? item[h] : ''; }); });
    studentSheet.getRange(studentSheet.getLastRow() + 1, 1, studentValues.length, studentHeaders.length).setValues(studentValues);
  }

  var existingGuruMaps = identityBuildLookupMapsV56(ss);
  var guruSheet = ss.getSheetByName('MasterGuru');
  var newGuruRows = [];
  preview.teachers.forEach(function(item) {
    if (Object.prototype.hasOwnProperty.call(existingGuruMaps.guruByKey, item.key)) {
      if (existingGuruMaps.guruByKey[item.key] === '__CONFLICT__') conflicts.push({ type: 'teacher', key: item.key, reason: 'Beberapa guru_id berbeda untuk identitas yang sama' });
      return;
    }
    var id = 'GRU_' + Utilities.getUuid().replace(/-/g, '');
    existingGuruMaps.guruByKey[item.key] = id;
    newGuruRows.push([id, item.canonicalName, item.key, JSON.stringify(item.aliases), item.active ? 'aktif' : 'nonaktif', now, now]);
  });
  if (newGuruRows.length) guruSheet.getRange(guruSheet.getLastRow() + 1, 1, newGuruRows.length, 7).setValues(newGuruRows);

  var maps = identityBuildLookupMapsV56(ss);
  var updated = {};
  function fillIdColumn(sheetName, idHeader, kind) {
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet || sheet.getLastRow() < 2) return 0;
    var values = sheet.getDataRange().getValues();
    var headers = values[0].map(function(h) { return String(h || '').trim(); });
    var idIndex = headers.indexOf(idHeader);
    var nameIndex = headers.indexOf(arguments.length > 3 && arguments[3] ? arguments[3] : (kind === 'student' ? 'child_name' : 'guru'));
    if (idIndex < 0 || nameIndex < 0) return 0;
    var unitIndex = headers.indexOf('unit'), classIndex = headers.indexOf('kelas');
    var output = [], count = 0;
    for (var i = 1; i < values.length; i++) {
      var currentId = String(values[i][idIndex] || '').trim();
      var id = currentId;
      var name = String(values[i][nameIndex] || '').trim();
      if (!id && name && kind === 'student') {
        id = identityResolveStudentIdV56(name, unitIndex < 0 ? '' : values[i][unitIndex], classIndex < 0 ? '' : values[i][classIndex], maps);
      } else if (!id && name && kind === 'teacher') {
        var teacherKey = identityNormalizeTeacherKeyV56(name);
        id = teacherKey && maps.guruByKey[teacherKey];
        if (id === '__CONFLICT__') id = '';
      }
      if (id && !currentId) count++;
      output.push([id || currentId]);
    }
    if (count) sheet.getRange(2, idIndex + 1, output.length, 1).setValues(output);
    return count;
  }

  updated.DataStudent = fillIdColumn('Data', 'student_id', 'student');
  updated.DataGuru = fillIdColumn('Data', 'guru_id', 'teacher');
  updated.KeuanganSantri = fillIdColumn('KeuanganSantri', 'student_id', 'student');
  updated.FotoSantri = fillIdColumn('FotoSantri', 'student_id', 'student');
  updated.Pencapaian = fillIdColumn('Pencapaian', 'student_id', 'student');
  updated.AbsensiGuru = fillIdColumn('AbsensiGuru', 'guru_id', 'teacher');
  updated.RekapGaji = fillIdColumn('RekapGaji', 'guru_id', 'teacher');
  updated.AkunGuru = fillIdColumn('Akun', 'guru_id', 'teacher', 'Nama_Terkait');

  var akun = ss.getSheetByName('Akun');
  if (akun && akun.getLastRow() > 1) {
    var accountData = akun.getDataRange().getValues();
    var accountHeaders = accountData[0].map(function(h) { return String(h || '').trim(); });
    var nameCol = accountHeaders.indexOf('Nama_Terkait');
    var roleCol = accountHeaders.indexOf('Role');
    var idsCol = accountHeaders.indexOf('student_ids');
    if (nameCol >= 0 && roleCol >= 0 && idsCol >= 0) {
      var out = [], changed = 0;
      for (var a = 1; a < accountData.length; a++) {
        var current = String(accountData[a][idsCol] || '').trim();
        var role = String(accountData[a][roleCol] || '').trim().toLowerCase();
        var ids = [];
        if (!current && role === 'wali') {
          String(accountData[a][nameCol] || '').split(',').map(function(n) {
            var key = securityNormalizeNameV55(n);
            if (key && maps.studentByName[key] && maps.studentByName[key] !== '__CONFLICT__' && ids.indexOf(maps.studentByName[key]) === -1) ids.push(maps.studentByName[key]);
          });
          if (ids.length) changed++;
          current = ids.join(',');
        }
        out.push([current]);
      }
      if (changed) akun.getRange(2, idsCol + 1, out.length, 1).setValues(out);
      updated.AkunWali = changed;
    }
  }

  return {
    ok: true,
    mode: 'APPLIED_FILL_BLANK_IDS',
    created: { students: newStudentRows.length, teachers: newGuruRows.length },
    updated: updated,
    conflicts: conflicts,
    message: 'ID dibuat dan hanya kolom ID yang kosong diisi. ID lama yang sudah terisi tidak ditimpa.'
  };
}

function checkAndInitSheets() {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  let akun = ss.getSheetByName('Akun');
  if (!akun) {
    akun = ss.insertSheet('Akun');
    // Tidak membuat akun contoh/default. Akun harus diisi administrator.
    akun.appendRow(['Username','Password','Role','Nama_Terkait','Nomor_WA','guru_id','student_ids']);
  } else {
    // Kolom identitas hanya ditambahkan di ujung; data akun lama tidak ditimpa.
    initSheet(ss, 'Akun', ['Username','Password','Role','Nama_Terkait','Nomor_WA','guru_id','student_ids']);
  }
  initSheet(ss, 'Data', ['child_name','unit','kelas','guru','type','jilid_number','page_from','surah_number','ayat_count','fluency_stars','date','status','juz','tilawah_surah','tilawah_ayat','attendance_type','attendance_status','subject','points','points_note','points_rule_name','points_rule_active','latitude','longitude','status_geofence','record_id','student_id','guru_id']);
  initSheet(ss, 'KeuanganSantri', ['record_id','date','unit','kelas','child_name','kategori','nominal','keterangan','iuran_range','input_by','student_id']);
  initSheet(ss, 'BukuKas', ['record_id','date','jenis','kategori','nominal','keterangan','input_by']);
  initSheet(ss, 'RekapGaji', ['record_id','date','guru','periode','hadir_sistem','rincian_gaji','total_gaji','guru_id']);
  initSheet(ss, 'MasterKategori', ['record_id','jenis','kategori','aktif']);
  initSheet(ss, 'FotoSantri', ['record_id','child_name','drive_id','url','uploaded_at','student_id']);
  initSheet(ss, 'Pencapaian', ['record_id','child_name','tanggal','jenis','detail','drive_id','url','keterangan','student_id']);
  initSheet(ss, 'LogAktivitas', ['record_id','timestamp','user','aksi','sheet','detail']);
  initSheet(ss, 'AbsensiGuru', ['record_id','date','guru','guru_id','sesi','posisi_1_peran','posisi_1_kelas','posisi_1_tarif','posisi_1_murid','posisi_2_peran','posisi_2_kelas','posisi_2_tarif','posisi_2_murid','posisi_3_peran','posisi_3_kelas','posisi_3_tarif','posisi_3_murid','posisi_4_peran','posisi_4_kelas','posisi_4_tarif','posisi_4_murid','pengganti_untuk','pengganti_peran','pengganti_kelas','pengganti_tarif','pengganti_2_untuk','pengganti_2_peran','pengganti_2_kelas','pengganti_2_tarif','total_fee','latitude','longitude','status_geofence','input_by','catatan']);
  initSheet(ss, 'AuditKeuangan', ['record_id','timestamp','user','aksi','sheet','record_id_target','data_lama','data_baru']);
  initSheet(ss, 'MasterSantri', ['student_id','nama','unit','kelas','status','contexts_json','created_at','updated_at']);
  initSheet(ss, 'MasterGuru', ['guru_id','nama','nama_kunci','alias_json','status','created_at','updated_at']);

  const mk = ss.getSheetByName('MasterKategori');
  if (mk && mk.getLastRow() <= 1) {
    const defaults = [
      ['Pemasukan','Infaq/Sedekah'],['Pemasukan','SPP/Iuran'],['Pemasukan','Daftar Ulang'],
      ['Pemasukan','Seragam'],['Pemasukan','Buku'],['Pemasukan','Donasi'],['Pemasukan','Lainnya'],
      ['Pengeluaran','Operasional'],['Pengeluaran','Gaji Guru'],['Pengeluaran','Transport Guru'],
      ['Pengeluaran','Inventaris'],['Pengeluaran','Konsumsi'],['Pengeluaran','Listrik/Air'],['Pengeluaran','Lainnya']
    ];
    defaults.forEach(function(pair, i) {
      mk.appendRow(['MK_' + Date.now() + '_' + i, pair[0], pair[1], true]);
    });
  }
}

function initSheet(ss, name, headers) {
  let s = ss.getSheetByName(name);
  if (!s) {
    s = ss.insertSheet(name);
    s.appendRow(headers);
  } else {
    const existing = s.getRange(1, 1, 1, Math.max(1, s.getLastColumn())).getValues()[0];
    const missing = headers.filter(function(h) { return !existing.includes(h); });
    if (missing.length > 0) {
      s.getRange(1, existing.length + 1, 1, missing.length).setValues([missing]);
    }
  }
}

function doGet(e) {
  return secureHandleRequestV55(e, 'GET');
}

function doPost(e) {
  return secureHandleRequestV55(e, 'POST');
}

// Menangani preflight request (CORS)
function doOptions(e) {
  return ContentService.createTextOutput('')
    .setMimeType(ContentService.MimeType.TEXT)
    .setHeader('Access-Control-Allow-Origin', '*')
    .setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
    .setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

// (Fungsi doOptions ganda telah dihapus)

function handleRequest(e) {
  try {
    let p = {};
    if (e && e.postData && e.postData.contents) p = JSON.parse(e.postData.contents);
    else if (e && e.parameter) p = e.parameter;

    const action = p.action;
    let result;

    const PUBLIC_ACTIONS = ['login', 'ping'];
    if (PUBLIC_ACTIONS.indexOf(action) === -1) {
      const sess = validateSession(p.token);
      if (!sess) {
        return ContentService.createTextOutput(JSON.stringify({
          error: 'SESSION_INVALID', message: 'Sesi tidak valid atau kedaluwarsa. Silakan login ulang.'
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    switch (action) {
      case 'login': result = prosesLogin(p.username, p.password); break;
      case 'logout': destroySession(p.token); result = { sukses: true }; break;
      case 'getAllAppState': result = getAllAppState(p); break;
      case 'saveSheetData': result = saveSheetData(p.sheetName, p.record); break;
      case 'saveBatch': result = saveBatchData(p.sheetName, p.records); break;
      case 'updateSheetData': result = updateSheetData(p.sheetName, p.record); break;
      case 'deleteSheetData': result = deleteSheetData(p.sheetName, p.record); break;
      case 'uploadFoto': result = uploadFoto(p); break;
      case 'logAktivitas': result = logAktivitas(p); break;
      case 'simpanAbsenGuru': result = simpanAbsenGuru(p); break;
      case 'updateAbsenGuru': result = updateAbsenGuru(p); break;
      case 'getKalenderGuru': result = getKalenderGuru(p); break;
      case 'getRekapGaji': result = getRekapGaji(p); break;
      case 'getAuditKeuangan': result = getAuditKeuangan(p); break;
      case 'ping': result = { ok: true, time: new Date().toISOString() }; break;
      default: result = { error: 'Unknown action: ' + action };
    }

    return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ error: err.toString(), stack: err.stack })).setMimeType(ContentService.MimeType.JSON);
  }
}

function validateRecord(sheetName, record) {
  const errors = [];
  if (record.nominal !== undefined && record.nominal !== '') {
    const n = parseFloat(record.nominal);
    if (isNaN(n)) errors.push('Nominal harus angka');
    else if (n < 0) errors.push('Nominal tidak boleh negatif');
    else if (n > 1000000000) errors.push('Nominal tidak wajar (>1 miliar)');
  }
  if (record.date) {
    const d = new Date(record.date);
    const limit = new Date();
    limit.setDate(limit.getDate() + 1);
    if (d > limit) errors.push('Tanggal tidak boleh masa depan');
  }
  if (record.points !== undefined && record.points !== '') {
    const p = parseFloat(record.points);
    if (!isNaN(p) && (p < -1000 || p > 1000)) errors.push('Poin di luar range wajar');
  }
  return errors;
}

function writeAudit(user, aksi, sheetName, recordId, dataLama, dataBaru) {
  try {
    const ss = SpreadsheetApp.openByUrl(SHEET_URL);
    const sheet = ss.getSheetByName('AuditKeuangan');
    if (!sheet) return;
    const id = "AUD_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    sheet.appendRow([id, new Date().toISOString(), user || 'system', aksi, sheetName, recordId, JSON.stringify(dataLama || {}), JSON.stringify(dataBaru || {})]);
  } catch (e) {}
}

function getAuditKeuangan(payload) {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AuditKeuangan');
  if (!sheet) return { sukses: true, data: [] };
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return { sukses: true, data: [] };
  const h = data[0];
  const out = [];
  const limit = payload.limit || 100;
  for (let i = data.length - 1; i >= 1 && out.length < limit; i--) {
    const o = {};
    for (let j = 0; j < h.length; j++) o[h[j]] = data[i][j];
    o.__backendId = o.record_id;
    out.push(o);
  }
  return { sukses: true, data: out };
}

function prosesLogin(username, password) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const data = ss.getSheetByName('Akun').getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0].toString().trim() === username.toString().trim() && data[i][1].toString() === password.toString()) {
      return { sukses: true, username: data[i][0], role: data[i][2], nama_terkait: data[i][3] || "", token: createSession(data[i][0], data[i][2]) };
    }
  }
  return { sukses: false, pesan: "Username atau password salah!" };
}

function simpanAbsenGuru(payload) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const identityMaps = identityBuildLookupMapsV56(ss);
  const r = identityAttachIdsV56('AbsensiGuru', payload.record, identityMaps);
  const today = r.date.split('T')[0];

  const rows = sheet.getDataRange().getValues();
  const h = rows[0];
  const idxDate = h.indexOf('date');
  const idxGuru = h.indexOf('guru');
  const idxSesi = h.indexOf('sesi');
  const idxP1p = h.indexOf('posisi_1_peran');
  const idxP1k = h.indexOf('posisi_1_kelas');
  const idxP2p = h.indexOf('posisi_2_peran');
  const idxP2k = h.indexOf('posisi_2_kelas');
  const idxPg = h.indexOf('pengganti_peran');

  const normGuru = function(s) { return (s || '').toString().toLowerCase().trim(); };
  const normVal = function(s) { return (s || '').toString().toLowerCase().trim(); };

  // ===== VALIDASI 1: Guru sudah absen sesi ini hari ini (case-insensitive) =====
  if (!r.force_override) {
    for (let i = 1; i < rows.length; i++) {
      const rowDateStr = (rows[i][idxDate] instanceof Date)
        ? rows[i][idxDate].toISOString().split('T')[0]
        : rows[i][idxDate].toString().split('T')[0];
      if (rowDateStr !== today) continue;
      if (rows[i][idxSesi] !== r.sesi) continue;
      if (normGuru(rows[i][idxGuru]) === normGuru(r.guru)) {
        return {
          sukses: false,
          error: 'SUDAH_ABSEN',
          message: r.guru + ' sudah absen ' + r.sesi + ' hari ini (baris ' + (i + 1) + '). Yakin mau absen lagi?'
        };
      }
    }
  }

  // ===== VALIDASI 2: Posisi sudah dipegang guru lain di sesi yang sama (case-insensitive) =====
  if (!r.force_override) {
    const usedPositions = new Set();
    for (let i = 1; i < rows.length; i++) {
      const rowDateStr = (rows[i][idxDate] instanceof Date)
        ? rows[i][idxDate].toISOString().split('T')[0]
        : rows[i][idxDate].toString().split('T')[0];
      if (rowDateStr !== today) continue;
      if (rows[i][idxSesi] !== r.sesi) continue;
      if (rows[i][idxP1p]) usedPositions.add(normVal(rows[i][idxP1p]) + '|' + normVal(rows[i][idxP1k]));
      if (rows[i][idxP2p]) usedPositions.add(normVal(rows[i][idxP2p]) + '|' + normVal(rows[i][idxP2k]));
      if (rows[i][h.indexOf('posisi_3_peran')]) usedPositions.add(normVal(rows[i][h.indexOf('posisi_3_peran')]) + '|' + normVal(rows[i][h.indexOf('posisi_3_kelas')]));
      if (rows[i][h.indexOf('posisi_4_peran')]) usedPositions.add(normVal(rows[i][h.indexOf('posisi_4_peran')]) + '|' + normVal(rows[i][h.indexOf('posisi_4_kelas')]));
    }
    const conflicts = [];
    if (r.posisi_1_peran && usedPositions.has(normVal(r.posisi_1_peran) + '|' + normVal(r.posisi_1_kelas))) {
      conflicts.push(r.posisi_1_peran + ' ' + (r.posisi_1_kelas || ''));
    }
    if (r.posisi_2_peran && usedPositions.has(normVal(r.posisi_2_peran) + '|' + normVal(r.posisi_2_kelas))) {
      conflicts.push(r.posisi_2_peran + ' ' + (r.posisi_2_kelas || ''));
    }
    if (conflicts.length > 0) {
      return {
        sukses: false,
        error: 'DUPLIKAT',
        konflik: conflicts,
        message: 'Posisi sudah dipegang guru lain: ' + conflicts.join(', ')
      };
    }
  }

  const t1 = parseInt(r.posisi_1_tarif) || 0;
  const t2 = parseInt(r.posisi_2_tarif) || 0;
  const t3 = parseInt(r.posisi_3_tarif) || 0;
  const t4 = parseInt(r.posisi_4_tarif) || 0;
  const tPengganti = parseInt(r.pengganti_tarif) || 0;
  const tPengganti2 = parseInt(r.pengganti_2_tarif) || 0;
  r.total_fee = t1 + t2 + t3 + t4 + tPengganti + tPengganti2;

  const recordId = r.record_id || "AG_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
  r.record_id = recordId;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const rowData = headers.map(function(h) { return r[h] !== undefined ? r[h] : ''; });
  sheet.appendRow(rowData);
  return { sukses: true, record_id: recordId, total_fee: r.total_fee };
}
function updateAbsenGuru(payload) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const identityMaps = identityBuildLookupMapsV56(ss);
  const r = identityAttachIdsV56('AbsensiGuru', payload.record, identityMaps);
  const targetId = r.record_id || r.__backendId;

  if (!targetId) {
    // Tidak ada record_id → append baru
    return simpanAbsenGuru({ record: r, force_override: true });
  }

  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const idI = headers.indexOf('record_id');
  if (idI === -1) return { sukses: false, error: 'Kolom record_id tidak ditemukan' };

  const today = (r.date || '').split('T')[0];
  const normGuru = function(s) { return (s || '').toString().toLowerCase().trim(); };
  const normVal = function(s) { return (s || '').toString().toLowerCase().trim(); };
  const idxDate = headers.indexOf('date');
  const idxGuru = headers.indexOf('guru');
  const idxSesi = headers.indexOf('sesi');

  // Cari baris target
  let targetRow = -1;
  for (let i = 1; i < data.length; i++) {
    if (data[i][idI] === targetId) {
      targetRow = i + 1;
      break;
    }
  }

  if (targetRow === -1) {
    // Record tidak ditemukan → append baru
    return simpanAbsenGuru({ record: r, force_override: true });
  }

  // VALIDASI: cek duplikat terhadap baris LAIN (bukan baris yang diedit)
  for (let i = 1; i < data.length; i++) {
    if (i + 1 === targetRow) continue; // skip baris sendiri
    const rowDateStr = (data[i][idxDate] instanceof Date)
      ? data[i][idxDate].toISOString().split('T')[0]
      : data[i][idxDate].toString().split('T')[0];
    if (rowDateStr !== today) continue;
    if (data[i][idxSesi] !== r.sesi) continue;
    if (normGuru(data[i][idxGuru]) === normGuru(r.guru)) {
      return {
        sukses: false,
        error: 'DUPLIKAT_LAIN',
        message: 'Sudah ada absen ' + r.guru + ' di ' + r.sesi + ' tanggal ini (baris ' + (i + 1) + '). Hapus yang lama dulu.'
      };
    }
  }

  const t1 = parseInt(r.posisi_1_tarif) || 0;
  const t2 = parseInt(r.posisi_2_tarif) || 0;
  const t3 = parseInt(r.posisi_3_tarif) || 0;
  const t4 = parseInt(r.posisi_4_tarif) || 0;
  const tPengganti = parseInt(r.pengganti_tarif) || 0;
  const tPengganti2 = parseInt(r.pengganti_2_tarif) || 0;
  r.total_fee = t1 + t2 + t3 + t4 + tPengganti + tPengganti2;

  r.record_id = targetId;
  const rowData = headers.map(function(h) { return r[h] !== undefined ? r[h] : ''; });

  sheet.getRange(targetRow, 1, 1, rowData.length).setValues([rowData]);
  return { sukses: true, record_id: targetId, total_fee: r.total_fee };
}
// Ubah tanggal dari Google Sheets menjadi YYYY-MM-DD tanpa menggeser hari akibat UTC.
function normalizeAbsensiDateV55(value, timeZone) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, timeZone || 'Asia/Jakarta', 'yyyy-MM-dd');
  }
  var raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  var iso = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  // Format teks lokal Indonesia: DD/MM/YYYY, DD-MM-YYYY, atau DD.MM.YYYY.
  var local = raw.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (local) {
    var day = Number(local[1]), month = Number(local[2]), year = Number(local[3]);
    var check = new Date(year, month - 1, day);
    if (check.getFullYear() === year && check.getMonth() === month - 1 && check.getDate() === day) {
      return String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
    }
  }
  var parsed = new Date(raw);
  if (isNaN(parsed.getTime())) return '';
  return Utilities.formatDate(parsed, timeZone || 'Asia/Jakarta', 'yyyy-MM-dd');
}

// Alias nama hanya untuk guru yang telah dikonfirmasi pengguna sebagai orang yang sama.
// Nama lain tetap dibandingkan lengkap (termasuk gelar) sampai memiliki guru_id.
function normalizeTeacherIdentityV55(value) {
  return identityNormalizeTeacherKeyV56(value);
}

function getKalenderGuru(payload) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return { sukses: true, data: [] };
  const h = rows[0];
  const timeZone = ss.getSpreadsheetTimeZone() || 'Asia/Jakarta';
  const iD = h.indexOf('date'), iG = h.indexOf('guru'), iGId = h.indexOf('guru_id'), iS = h.indexOf('sesi');
  const iP1 = h.indexOf('posisi_1_peran'), iK1 = h.indexOf('posisi_1_kelas'), iT1 = h.indexOf('posisi_1_tarif');
  const iP2 = h.indexOf('posisi_2_peran'), iK2 = h.indexOf('posisi_2_kelas'), iT2 = h.indexOf('posisi_2_tarif');
  const iPu = h.indexOf('pengganti_untuk'), iPp = h.indexOf('pengganti_peran'), iPk = h.indexOf('pengganti_kelas'), iPt = h.indexOf('pengganti_tarif');
  const iTot = h.indexOf('total_fee');
  const gF = payload.guru || '', mF = payload.month || '';
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const rd = normalizeAbsensiDateV55(rows[i][iD], timeZone);
    if (!rd) continue;
    const rowGuruId = iGId === -1 ? '' : String(rows[i][iGId] || '').trim();
    const filterGuruId = String(payload.guru_id || '').trim();
    if (filterGuruId && rowGuruId ? rowGuruId !== filterGuruId : (gF && normalizeTeacherIdentityV55(rows[i][iG]) !== normalizeTeacherIdentityV55(gF))) continue;
    if (mF && !rd.startsWith(mF)) continue;
    out.push({
      date: rd, guru: rows[i][iG], guru_id: iGId === -1 ? '' : rows[i][iGId], sesi: rows[i][iS],
      posisi_1: rows[i][iP1] ? { peran: rows[i][iP1], kelas: rows[i][iK1], tarif: rows[i][iT1] } : null,
      posisi_2: rows[i][iP2] ? { peran: rows[i][iP2], kelas: rows[i][iK2], tarif: rows[i][iT2] } : null,
      pengganti: rows[i][iPu] ? { untuk: rows[i][iPu], peran: rows[i][iPp], kelas: rows[i][iPk], tarif: rows[i][iPt] } : null,
      total_fee: parseInt(rows[i][iTot]) || 0
    });
  }
  return { sukses: true, data: out };
}

function getRekapGaji(payload) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return { sukses: true, totalSesi: 0, totalFee: 0, perPosisi: {}, sesiDetail: [] };
  const h = rows[0];
  const timeZone = ss.getSpreadsheetTimeZone() || 'Asia/Jakarta';
  const iD = h.indexOf('date'), iG = h.indexOf('guru'), iS = h.indexOf('sesi');
  const iP1 = h.indexOf('posisi_1_peran'), iK1 = h.indexOf('posisi_1_kelas'), iT1 = h.indexOf('posisi_1_tarif');
  const iP2 = h.indexOf('posisi_2_peran'), iK2 = h.indexOf('posisi_2_kelas'), iT2 = h.indexOf('posisi_2_tarif');
  const iPu = h.indexOf('pengganti_untuk'), iPp = h.indexOf('pengganti_peran'), iPk = h.indexOf('pengganti_kelas'), iPt = h.indexOf('pengganti_tarif');
  const iGId = h.indexOf('guru_id');
  const gF = payload.guru || '', gId = String(payload.guru_id || '').trim(), sD = payload.startDate || '', eD = payload.endDate || '';
  const perPosisi = {};
  const sesiDetail = [];
  let totalSesi = 0, totalFee = 0;
  for (let i = 1; i < rows.length; i++) {
    const rd = normalizeAbsensiDateV55(rows[i][iD], timeZone);
    if (!rd) continue;
    const rowGuruId = iGId === -1 ? '' : String(rows[i][iGId] || '').trim();
    if (gId && rowGuruId ? rowGuruId !== gId : (gF && normalizeTeacherIdentityV55(rows[i][iG]) !== normalizeTeacherIdentityV55(gF))) continue;
    if (sD && rd < sD) continue;
    if (eD && rd > eD) continue;
    totalSesi++;
    const p1 = { peran: rows[i][iP1], kelas: rows[i][iK1], tarif: parseInt(rows[i][iT1]) || 0 };
    const p2 = { peran: rows[i][iP2], kelas: rows[i][iK2], tarif: parseInt(rows[i][iT2]) || 0 };
    
    const iP3 = h.indexOf('posisi_3_peran'), iK3 = h.indexOf('posisi_3_kelas'), iT3 = h.indexOf('posisi_3_tarif');
    const iP4 = h.indexOf('posisi_4_peran'), iK4 = h.indexOf('posisi_4_kelas'), iT4 = h.indexOf('posisi_4_tarif');
    
    const p3 = iP3 !== -1 && rows[i][iP3] ? { peran: rows[i][iP3], kelas: rows[i][iK3], tarif: parseInt(rows[i][iT3]) || 0 } : { peran: '', tarif: 0 };
    const p4 = iP4 !== -1 && rows[i][iP4] ? { peran: rows[i][iP4], kelas: rows[i][iK4], tarif: parseInt(rows[i][iT4]) || 0 } : { peran: '', tarif: 0 };

    const pg = { untuk: rows[i][iPu], peran: rows[i][iPp], kelas: rows[i][iPk], tarif: parseInt(rows[i][iPt]) || 0 };
    
    const iPu2 = h.indexOf('pengganti_2_untuk'), iPp2 = h.indexOf('pengganti_2_peran'), iPk2 = h.indexOf('pengganti_2_kelas'), iPt2 = h.indexOf('pengganti_2_tarif');
    const pg2 = (iPu2 !== -1 && rows[i][iPu2]) ? { untuk: rows[i][iPu2], peran: rows[i][iPp2], kelas: rows[i][iPk2], tarif: parseInt(rows[i][iPt2]) || 0 } : { untuk: '', peran: '', tarif: 0 };

    const rowFee = p1.tarif + p2.tarif + p3.tarif + p4.tarif + pg.tarif + pg2.tarif;
    totalFee += rowFee;
    const addP = function(peran, tarif) {
      if (!peran) return;
      if (!perPosisi[peran]) perPosisi[peran] = { peran: peran, count: 0, total: 0 };
      perPosisi[peran].count++;
      perPosisi[peran].total += tarif;
    };
    addP(p1.peran, p1.tarif);
    addP(p2.peran, p2.tarif);
    addP(p3.peran, p3.tarif);
    addP(p4.peran, p4.tarif);
    if (pg.peran) addP('Guru Pengganti (' + pg.peran + ')', pg.tarif);
    if (pg2.peran) addP('Guru Pengganti 2 (' + pg2.peran + ')', pg2.tarif);
    sesiDetail.push({
      date: rd, sesi: rows[i][iS],
      posisi_1: p1.peran ? p1 : null,
      posisi_2: p2.peran ? p2 : null,
      pengganti: pg.peran ? pg : null,
      pengganti_2: pg2.peran ? pg2 : null,
      total: rowFee
    });
  }
  return { sukses: true, totalSesi: totalSesi, totalFee: totalFee, perPosisi: perPosisi, sesiDetail: sesiDetail };
}

function getAllAppState(payload) {
  const fetchAll = payload.fetchAll || false;
  const role = (payload.role || '').toLowerCase();
  const names = payload.names || [];
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const limitDate = new Date();
  limitDate.setMonth(limitDate.getMonth() - 2);

  function fetchData(sheetName, isFiltered, filterCol, allowedVals, forceAll) {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) return [];
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];
    const h = data[0];
    const result = [];
    const idI = h.indexOf('record_id');
    const dI = h.indexOf('date');
    const fI = h.indexOf(filterCol);
    const tI = h.indexOf('type');
    for (let i = 1; i < data.length; i++) {
      const rawD = data[i][dI];
      const rowType = tI !== -1 ? data[i][tI] : '';
      // Baris master santri (type kosong + identitas unit/kelas) wajib selalu ikut
      // agar daftar absensi tidak kehilangan murid hanya karena tanggal baris lama.
      const isStudentMaster = !rowType.toString().trim() &&
        String(data[i][h.indexOf('child_name')] || '').trim() &&
        String(data[i][h.indexOf('unit')] || '').trim() &&
        String(data[i][h.indexOf('kelas')] || '').trim();
      const isMaster = rowType.toString().includes('Master') ||
        rowType.toString().includes('Aturan Poin') || !!isStudentMaster;
      const rowD = (rawD instanceof Date) ? rawD : new Date(rawD);
      if (!fetchAll && !forceAll && !isMaster && rawD && rowD < limitDate) continue;
      const hasLinkedStudentIds = filterCol === 'child_name' && String(payload.student_ids || '').trim();
      if (isFiltered && fI !== -1 && (allowedVals.length > 0 || hasLinkedStudentIds)) {
        const isStudentNameFilter = filterCol === 'child_name';
        const allowedStudentIds = isStudentNameFilter
          ? String(payload.student_ids || '').split(',').map(function(id) { return id.trim(); }).filter(Boolean)
          : [];
        const studentIdIndex = isStudentNameFilter ? h.indexOf('student_id') : -1;
        let match = false;
        if (isStudentNameFilter && allowedStudentIds.length && studentIdIndex !== -1 && data[i][studentIdIndex]) {
          match = allowedStudentIds.indexOf(String(data[i][studentIdIndex]).trim()) !== -1;
        } else {
          const cv = isStudentNameFilter
            ? normalizeStudentName(data[i][fI])
            : (data[i][fI] || '').toString().trim().toLowerCase();
          for (let k = 0; k < allowedVals.length; k++) {
            const allowed = isStudentNameFilter
              ? normalizeStudentName(allowedVals[k])
              : String(allowedVals[k] || '').trim().toLowerCase();
            if (allowed === cv) { match = true; break; }
          }
        }
        if (!match) continue;
      }
      const obj = {};
      for (let j = 0; j < h.length; j++) {
        let v = data[i][j];
        if (v instanceof Date) v = v.toISOString();
        obj[h[j]] = v;
      }
      if (!obj.record_id) {
        obj.record_id = 'ID_' + new Date().getTime() + '_' + i + Math.floor(Math.random() * 1000);
        if (idI !== -1) sheet.getRange(i + 1, idI + 1).setValue(obj.record_id);
      }
      obj.__backendId = obj.record_id;
      result.push(obj);
    }
    return result;
  }

  function fetchSimple(sheetName) {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) return [];
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];
    const h = data[0];
    const out = [];
    for (let i = 1; i < data.length; i++) {
      const obj = {};
      for (let j = 0; j < h.length; j++) {
        let v = data[i][j];
        if (v instanceof Date) {
          // Kirim tanggal absensi sebagai tanggal lokal Sheet, bukan ISO UTC.
          v = sheetName === 'AbsensiGuru' && h[j] === 'date'
            ? Utilities.formatDate(v, ss.getSpreadsheetTimeZone() || 'Asia/Jakarta', 'yyyy-MM-dd')
            : v.toISOString();
        }
        obj[h[j]] = v;
      }
      obj.__backendId = obj.record_id;
      out.push(obj);
    }
    return out;
  }

  const res = {};
  res.data = fetchData('Data', false, null, null, false);
  res.masterKategori = fetchSimple('MasterKategori');
  res.fotoSantri = fetchSimple('FotoSantri');
  res.pencapaian = fetchSimple('Pencapaian');

  if (role === 'bendahara') {
    res.keuSantri = fetchData('KeuanganSantri', false, null, null, true);
    res.bukuKas = fetchData('BukuKas', false, null, null, true);
    res.absensiGuru = fetchSimple('AbsensiGuru');
    res.logAktivitas = fetchSimple('LogAktivitas').slice(-100);
    const akunSheet = ss.getSheetByName('Akun');
    const kontakWali = {};
    if (akunSheet) {
      const akunData = akunSheet.getDataRange().getValues();
      for (let i = 1; i < akunData.length; i++) {
        if (akunData[i][2].toString().toLowerCase() === 'wali') {
          const arrNames = akunData[i][3].toString().split(',');
          const noHp = akunData[i][4] ? akunData[i][4].toString().trim() : '';
          arrNames.forEach(function(n) {
            const cName = n.trim();
            if (cName) {
              const normalized = normalizeStudentName(cName);
              kontakWali[normalized] = noHp;
            }
          });
        }
      }
    }
    res.kontakWali = kontakWali;
  } else if (role === 'wali') {
    res.keuSantri = fetchData('KeuanganSantri', true, 'child_name', names, true);
    res.bukuKas = [];
    res.absensiGuru = [];
    res.kontakWali = {};
  } else if (role === 'guru') {
    res.keuSantri = [];
    res.bukuKas = [];
    const gName = normalizeTeacherIdentityV55(payload.guru || '');
    const gId = String(payload.guru_id || '').trim();
    res.absensiGuru = fetchSimple('AbsensiGuru').filter(function(a) {
      var rowId = String(a.guru_id || '').trim();
      if (gId && rowId) return rowId === gId;
      return normalizeTeacherIdentityV55(a.guru || '') === gName;
    });
    res.kontakWali = {};
  } else {
    res.keuSantri = [];
    res.bukuKas = [];
    res.absensiGuru = [];
    res.kontakWali = {};
  }
  return res;
}

function saveSheetData(sheetName, record) {
  checkAndInitSheets();
  const errors = validateRecord(sheetName, record);
  if (errors.length > 0) return { error: 'VALIDASI', messages: errors };

  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return false;
  record = identityAttachIdsV56(sheetName, record, identityBuildLookupMapsV56(ss));

  if (sheetName === 'Data' && record.type === 'Absensi' && record.child_name && record.date) {
    const today = record.date.split('T')[0];
    const data = sheet.getDataRange().getValues();
    const headers = data[0];
    const iChild = headers.indexOf('child_name');
    const iDate = headers.indexOf('date');
    const iType = headers.indexOf('type');
    const iRecordId = headers.indexOf('record_id');
    const iAttendance = headers.indexOf('attendance_status');
    for (let i = 1; i < data.length; i++) {
      const rowType = (data[i][iType] || '').toString();
      if (rowType !== 'Absensi') continue;
      const rowChild = (data[i][iChild] || '').toString().trim();
      if (rowChild !== record.child_name.trim()) continue;
      const rowDate = data[i][iDate];
      const rowDateStr = (rowDate instanceof Date) ? rowDate.toISOString().split('T')[0] : rowDate.toString().split('T')[0];
      if (rowDateStr === today) {
        return {
          error: 'DUPLIKAT_ABSENSI',
          message: 'Absen ' + record.child_name + ' tanggal ' + today + ' sudah ada (status: ' + (data[i][iAttendance] || '-') + ').',
          existing_record_id: data[i][iRecordId]
        };
      }
    }
  }

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  if (!record.record_id) record.record_id = 'ID_' + new Date().getTime() + '_' + Math.floor(Math.random() * 10000);
  sheet.appendRow(headers.map(function(h) { return record[h] !== undefined ? record[h] : ''; }));
  return record.record_id;
}

function saveBatchData(sheetName, records) {
  checkAndInitSheets();
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return { sukses: false, error: 'Sheet tidak ditemukan' };
  if (!records || records.length === 0) return { sukses: false, error: 'Tidak ada data' };

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const identityMaps = identityBuildLookupMapsV56(ss);
  const rows = [];
  const results = [];

  let existingData = null;
  let iChild = -1, iDate = -1, iType = -1, iAttendance = -1;
  if (sheetName === 'Data') {
    existingData = sheet.getDataRange().getValues();
    iChild = headers.indexOf('child_name');
    iDate = headers.indexOf('date');
    iType = headers.indexOf('type');
    iAttendance = headers.indexOf('attendance_status');
  }

  records.forEach(function(record, idx) {
    record = identityAttachIdsV56(sheetName, record, identityMaps);
    const errors = validateRecord(sheetName, record);
    if (errors.length > 0) {
      results.push({ ok: false, error: 'VALIDASI', messages: errors, name: record.child_name, index: idx });
      return;
    }

    if (sheetName === 'Data' && record.type === 'Absensi' && record.child_name && record.date && existingData) {
      const today = record.date.split('T')[0];
      const childName = record.child_name.trim();
      let dup = false;
      for (let i = 1; i < existingData.length; i++) {
        const rt = (existingData[i][iType] || '').toString();
        if (rt !== 'Absensi') continue;
        const rc = (existingData[i][iChild] || '').toString().trim();
        if (rc !== childName) continue;
        const rd = existingData[i][iDate];
        const rdStr = (rd instanceof Date) ? rd.toISOString().split('T')[0] : rd.toString().split('T')[0];
        if (rdStr === today) { dup = true; break; }
      }
      if (dup) {
        results.push({ ok: false, error: 'DUPLIKAT_ABSENSI', name: record.child_name, index: idx });
        return;
      }
    }

    if (!record.record_id) record.record_id = 'ID_' + Date.now() + '_' + idx + '_' + Math.floor(Math.random() * 10000);
    rows.push(headers.map(function(h) { return record[h] !== undefined ? record[h] : ''; }));
    results.push({ ok: true, record_id: record.record_id, name: record.child_name, index: idx });
  });

  if (rows.length > 0) {
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, rows.length, headers.length).setValues(rows);
  }

  return { sukses: true, results: results, saved: rows.length };
}

function updateSheetData(sheetName, record) {
  const errors = validateRecord(sheetName, record);
  if (errors.length > 0) return { error: 'VALIDASI', messages: errors };
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return false;
  record = identityAttachIdsV56(sheetName, record, identityBuildLookupMapsV56(ss));
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const targetId = record.record_id || record.__backendId;
  const idI = headers.indexOf('record_id');
  if (idI === -1) return false;
  const ids = sheet.getRange(2, idI + 1, Math.max(1, sheet.getLastRow() - 1), 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (ids[i][0] === targetId) {
      if (sheetName === 'KeuanganSantri' || sheetName === 'BukuKas') {
        const oldRow = sheet.getRange(i + 2, 1, 1, headers.length).getValues()[0];
        const oldObj = {};
        headers.forEach(function(h, j) { oldObj[h] = oldRow[j]; });
        writeAudit(record.input_by || 'unknown', 'UPDATE', sheetName, targetId, oldObj, record);
      }
      sheet.getRange(i + 2, 1, 1, headers.length).setValues([headers.map(function(h) { return record[h] !== undefined ? record[h] : ''; })]);
      return true;
    }
  }
  return false;
}

function deleteSheetData(sheetName, record) {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return false;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const targetId = record.record_id || record.__backendId;
  const idI = headers.indexOf('record_id');
  if (idI === -1) return false;
  const ids = sheet.getRange(2, idI + 1, Math.max(1, sheet.getLastRow() - 1), 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (ids[i][0] === targetId) {
      if (sheetName === 'KeuanganSantri' || sheetName === 'BukuKas') {
        const oldRow = sheet.getRange(i + 2, 1, 1, headers.length).getValues()[0];
        const oldObj = {};
        headers.forEach(function(h, j) { oldObj[h] = oldRow[j]; });
        writeAudit(record.deleted_by || 'unknown', 'DELETE', sheetName, targetId, oldObj, null);
      }
      sheet.deleteRow(i + 2);
      return true;
    }
  }
  return false;
}

function uploadFoto(payload) {
  try {
    const fileName = payload.fileName;
    const base64 = payload.base64;
    const folderName = payload.folderName;
    const childName = payload.childName;
    const caption = payload.caption;
    const jenis = payload.jenis;

    const rootName = 'RQ_AnNuur_Foto';
    let rf = DriveApp.getFoldersByName(rootName);
    let rootFolder = rf.hasNext() ? rf.next() : DriveApp.createFolder(rootName);
    let sf = rootFolder.getFoldersByName(folderName || 'Umum');
    let subFolder = sf.hasNext() ? sf.next() : rootFolder.createFolder(folderName || 'Umum');

    const blob = Utilities.newBlob(Utilities.base64Decode(base64), 'image/jpeg', fileName);
    const file = subFolder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

    const fileId = file.getId();
    const thumbUrl = 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w400';

    const ss = SpreadsheetApp.openByUrl(SHEET_URL);
    if (jenis === 'pencapaian') {
      const sheet = ss.getSheetByName('Pencapaian');
      const id = 'PC_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
      sheet.appendRow([id, childName, new Date().toISOString(), 'foto', caption || '', fileId, thumbUrl, caption || '']);
      return { sukses: true, url: thumbUrl, driveId: fileId };
    } else {
      const sheet = ss.getSheetByName('FotoSantri');
      const id = 'FT_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
      const data = sheet.getDataRange().getValues();
      const h = data[0];
      const nIdx = h.indexOf('child_name');
      for (let i = data.length - 1; i >= 1; i--) {
        if (data[i][nIdx] === childName) sheet.deleteRow(i + 1);
      }
      sheet.appendRow([id, childName, fileId, thumbUrl, new Date().toISOString()]);
      return { sukses: true, url: thumbUrl, driveId: fileId };
    }
  } catch (err) {
    return { sukses: false, error: err.toString() };
  }
}

function logAktivitas(payload) {
  try {
    const ss = SpreadsheetApp.openByUrl(SHEET_URL);
    const sheet = ss.getSheetByName('LogAktivitas');
    if (!sheet) return { ok: false };
    const id = 'LOG_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    sheet.appendRow([id, new Date().toISOString(), payload.user || '', payload.aksi || '', payload.sheet || '', payload.detail || '']);
    return { ok: true };
  } catch (err) {
    return { ok: false };
  }
}
function cleanupDuplikatAbsenGuru() {
  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName('AbsensiGuru');
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return 'Tidak ada data';
  const headers = data[0];
  const iDate = headers.indexOf('date');
  const iGuru = headers.indexOf('guru');
  const iSesi = headers.indexOf('sesi');
  const iRecId = headers.indexOf('record_id');

  const seen = {};
  const rowsToDelete = [];

  for (let i = 1; i < data.length; i++) {
    const rawDate = data[i][iDate];
    const dateStr = (rawDate instanceof Date) ? rawDate.toISOString().split('T')[0] : rawDate.toString().split('T')[0];
    const guru = (data[i][iGuru] || '').toString().toLowerCase().trim();
    const sesi = (data[i][iSesi] || '').toString().trim();
    const key = dateStr + '|' + guru + '|' + sesi;
    if (seen[key]) {
      rowsToDelete.push(i + 1);
    } else {
      seen[key] = data[i][iRecId];
    }
  }

  rowsToDelete.sort(function(a, b) { return b - a; });
  rowsToDelete.forEach(function(rowNum) { sheet.deleteRow(rowNum); });
  return 'Dihapus ' + rowsToDelete.length + ' baris duplikat dari AbsensiGuru';
}

/* ==========================================================
   SECURITY LAYER v5.5 — DIGABUNG DARI backend/SecurityLayerV55.gs
   Tidak perlu membuat file SecurityLayerV55.gs terpisah.
   ========================================================== */

/*
 * RQ AN-NUUR — SECURITY LAYER v5.5
 *
 * File tambahan untuk project Google Apps Script yang sudah memiliki
 * Code.gs v5.4. Setelah file ini ditambahkan, arahkan doGet/doPost di
 * Code.gs ke secureHandleRequestV55().
 *
 * Tidak membuat akun bawaan. Password teks lama di-hash otomatis saat
 * login berhasil. Sesi berlaku maksimum 1 jam.
 */

function securityJsonV55(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

function securityNormalizeNameV55(value) {
  if (!value) return '';
  var s = String(value).normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  var words = s ? s.split(' ') : [];
  if (words[0] === 'm') words[0] = 'muhammad';
  return words.join(' ');
}

function securityAccountSheetV55() {
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var sheet = ss.getSheetByName('Akun');
  if (!sheet) {
    sheet = ss.insertSheet('Akun');
    sheet.appendRow(['Username', 'Password', 'Role', 'Nama_Terkait', 'Nomor_WA']);
  }
  return sheet;
}

function securityHeaderMapV55(headers) {
  var map = {};
  headers.forEach(function (h, i) {
    map[String(h || '').trim().toLowerCase()] = i;
  });
  return map;
}

var SECURITY_ALLOWED_ROLES_V55 = ['bendahara', 'guru', 'wali'];

function securityNormalizeRoleV55(value) {
  var role = String(value || '').trim().toLowerCase();
  return SECURITY_ALLOWED_ROLES_V55.indexOf(role) > -1 ? role : '';
}

function securityAccountByUsernameV55(username) {
  var sheet = securityAccountSheetV55();
  var data = sheet.getDataRange().getValues();
  if (data.length <= 1) return null;
  var headers = securityHeaderMapV55(data[0]);
  var iUser = headers.username;
  var iRole = headers.role;
  var iName = headers.nama_terkait;
  if (iUser === undefined || iRole === undefined) {
    throw new Error('Kolom Username/Role pada sheet Akun tidak ditemukan.');
  }
  var target = String(username || '').trim().toLowerCase();
  for (var i = 1; i < data.length; i++) {
    var current = String(data[i][iUser] || '').trim();
    if (current.toLowerCase() !== target) continue;
    return {
      row: i + 1,
      username: current,
      role: securityNormalizeRoleV55(data[i][iRole]),
      nama_terkait: iName === undefined ? '' : String(data[i][iName] || '').trim(),
      guru_id: headers.guru_id === undefined ? '' : String(data[i][headers.guru_id] || '').trim(),
      student_ids: headers.student_ids === undefined ? '' : String(data[i][headers.student_ids] || '').trim(),
      headers: headers,
      sheet: sheet
    };
  }
  return null;
}

function securityPasswordPepperV55() {
  var props = PropertiesService.getScriptProperties();
  var pepper = props.getProperty('RQ_PASSWORD_PEPPER_V55');
  if (!pepper) {
    pepper = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('RQ_PASSWORD_PEPPER_V55', pepper);
  }
  return pepper;
}

function securityHexV55(bytes) {
  return bytes.map(function (b) {
    return ('0' + (b & 0xFF).toString(16)).slice(-2);
  }).join('');
}

var SECURITY_PBKDF2_ITERATIONS_V55 = 10000;

function securityLegacyPasswordDigestV55(password, salt) {
  var message = String(salt) + '|' + String(password);
  var digest = Utilities.computeHmacSha256Signature(message, securityPasswordPepperV55());
  return securityHexV55(digest);
}

function securityPasswordDigestV55(password, salt, iterations) {
  var rounds = Number(iterations) || SECURITY_PBKDF2_ITERATIONS_V55;
  if (!Number.isInteger(rounds) || rounds < 10000 || rounds > 50000) {
    throw new Error('Jumlah iterasi password tidak valid.');
  }

  // PBKDF2-HMAC-SHA256, satu blok output 32-byte (INT32_BE(1)).
  // Utilities menerima Byte[] untuk nilai dan kunci HMAC.
  var keyBytes = Utilities.newBlob(String(password) + '|' + securityPasswordPepperV55()).getBytes();
  var saltBlock = Utilities.newBlob(String(salt)).getBytes().concat([0, 0, 0, 1]);
  var u = Utilities.computeHmacSha256Signature(saltBlock, keyBytes);
  var t = u.slice();

  for (var i = 1; i < rounds; i++) {
    u = Utilities.computeHmacSha256Signature(u, keyBytes);
    for (var j = 0; j < t.length; j++) {
      t[j] = (t[j] & 0xFF) ^ (u[j] & 0xFF);
    }
  }
  return securityHexV55(t);
}

function securityHashPasswordV55(password) {
  var salt = Utilities.getUuid().replace(/-/g, '');
  var rounds = SECURITY_PBKDF2_ITERATIONS_V55;
  var sep = String.fromCharCode(36);
  return ['V55PBKDF2', rounds, salt, securityPasswordDigestV55(password, salt, rounds)].join(sep);
}

function securityConstantTimeEqualV55(a, b) {
  a = String(a || '');
  b = String(b || '');
  var diff = a.length ^ b.length;
  var max = Math.max(a.length, b.length);
  for (var i = 0; i < max; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function securityVerifyPasswordV55(stored, supplied) {
  stored = String(stored == null ? '' : stored);
  supplied = String(supplied == null ? '' : supplied);
  if (!stored || !supplied) return { valid: false, needsUpgrade: false };
  var parts = stored.split(String.fromCharCode(36));
  if (parts.length === 4 && parts[0] === 'V55PBKDF2') {
    var rounds = Number(parts[1]);
    if (!Number.isInteger(rounds) || rounds < 10000 || rounds > 50000 || !/^[a-fA-F0-9]{32}$/.test(parts[2])) {
      return { valid: false, needsUpgrade: false };
    }
    return {
      valid: securityConstantTimeEqualV55(securityPasswordDigestV55(supplied, parts[2], rounds), parts[3]),
      needsUpgrade: false
    };
  }
  // Kompatibilitas untuk hash HMAC sementara yang dibuat versi awal v5.5.
  if (parts.length === 3 && parts[0] === 'V55') {
    return {
      valid: securityConstantTimeEqualV55(securityLegacyPasswordDigestV55(supplied, parts[1]), parts[2]),
      needsUpgrade: true
    };
  }
  // Password teks lama hanya diterima sekali dan langsung di-upgrade saat login sukses.
  return { valid: securityConstantTimeEqualV55(stored, supplied), needsUpgrade: true };
}

function securityCreateSessionV55(account) {
  var token = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperty('sess_' + token, JSON.stringify({
    username: account.username,
    created: Date.now()
  }));
  return token;
}

function securityDestroySessionV55(token) {
  if (token) PropertiesService.getScriptProperties().deleteProperty('sess_' + token);
}

function securityValidateSessionV55(token) {
  if (!token) return null;
  var props = PropertiesService.getScriptProperties();
  var key = 'sess_' + token;
  var raw = props.getProperty(key);
  if (!raw) return null;

  var saved;
  try {
    saved = JSON.parse(raw);
  } catch (err) {
    props.deleteProperty(key);
    return null;
  }

  var ttlMs = (typeof SESSION_TTL === 'number' && SESSION_TTL > 0 ? SESSION_TTL : 3600) * 1000;
  if (!saved.created || Date.now() - Number(saved.created) > ttlMs) {
    props.deleteProperty(key);
    return null;
  }

  // Peran dan nama selalu dibaca ulang dari Akun, bukan dipercaya dari browser
  // atau dari isi token lama.
  var account = securityAccountByUsernameV55(saved.username);
  if (!account || SECURITY_ALLOWED_ROLES_V55.indexOf(account.role) === -1) {
    props.deleteProperty(key);
    return null;
  }
  return {
    username: account.username,
    role: account.role,
    nama_terkait: account.nama_terkait || '',
    guru_id: account.guru_id || '',
    student_ids: account.student_ids || '',
    created: Number(saved.created)
  };
}

function securityLoginV55(username, password) {
  var account = securityAccountByUsernameV55(username);
  if (!account) {
    return { sukses: false, pesan: 'Username atau password salah.' };
  }
  if (SECURITY_ALLOWED_ROLES_V55.indexOf(account.role) === -1) {
    return { sukses: false, pesan: 'Peran akun tidak valid. Hubungi administrator.' };
  }

  var passwordIndex = account.headers.password;
  if (passwordIndex === undefined) {
    return { sukses: false, pesan: 'Kolom Password tidak ditemukan pada sheet Akun.' };
  }
  var stored = account.sheet.getRange(account.row, passwordIndex + 1).getValue();
  var verified = securityVerifyPasswordV55(stored, password);
  if (!verified.valid) return { sukses: false, pesan: 'Username atau password salah.' };

  if (verified.needsUpgrade) {
    account.sheet.getRange(account.row, passwordIndex + 1).setValue(securityHashPasswordV55(password));
  }

  var token = securityCreateSessionV55(account);
  return {
    sukses: true,
    username: account.username,
    role: account.role,
    nama_terkait: account.nama_terkait,
    guru_id: account.guru_id || '',
    student_ids: account.student_ids || '',
    token: token
  };
}

function securityRequireRoleV55(session, roles) {
  return !!session && roles.indexOf(session.role) > -1;
}

function securityRoleErrorV55() {
  return { error: 'FORBIDDEN', message: 'Akun Anda tidak memiliki izin untuk tindakan ini.' };
}

function securityNormalizeChildrenV55(value) {
  return String(value || '').split(',')
    .map(function (name) { return securityNormalizeNameV55(name); })
    .filter(Boolean);
}

function securityAllowedSheetsV55(action, sheetName, role) {
  var financeRoles = ['bendahara'];
  var teachingRoles = ['bendahara', 'guru'];
  if (sheetName === 'Data' || sheetName === 'AbsensiGuru') {
    return teachingRoles.indexOf(role) > -1;
  }
  if (['KeuanganSantri', 'BukuKas', 'RekapGaji', 'MasterKategori', 'FotoSantri', 'Pencapaian'].indexOf(sheetName) > -1) {
    return financeRoles.indexOf(role) > -1;
  }
  // Tidak ada endpoint umum untuk mengubah Akun, LogAktivitas, atau AuditKeuangan.
  return false;
}

function securityTeacherCanWriteDataV55(record) {
  var allowedTypes = [
    'Setoran Jilid', 'Setoran Jilid & Tilawah', 'Setoran Hafalan',
    'Setoran Buku', 'Setoran Doa', 'Setoran Hadits', 'Bimbel',
    'Poin', 'Absensi'
  ];
  return !!record && allowedTypes.indexOf(String(record.type || '').trim()) > -1;
}

function securityNormalizeTeacherIdentityV56(value) {
  var normalized = securityNormalizeNameV55(value);
  var base = normalized
    .replace(/^(?:ustadzah|ustadz)\s+/, '')
    .replace(/(?:\s+(?:(?:s|m)\s*(?:pd|ag|kim|kom|si|sos|e|m|th|hum|h|psi|t)(?:\s+i)?|amd))+$/g, '')
    .trim();
  return (base === 'sifa fauziah' || base === 'sifa fauziah dwi dara')
    ? 'sifa fauziah'
    : normalized;
}

function securityTeacherIdentityMatchesV56(rowGuruId, rowGuruName, session) {
  var accountId = String(session && session.guru_id || '').trim();
  var recordId = String(rowGuruId || '').trim();
  if (accountId && recordId) return accountId === recordId;
  return securityNormalizeTeacherIdentityV56(rowGuruName) === securityNormalizeTeacherIdentityV56(session && session.nama_terkait);
}

function securityStudentIdentityMatchesV56(rowStudentId, rowStudentName, record) {
  var targetId = String(record && record.student_id || '').trim();
  var savedId = String(rowStudentId || '').trim();
  if (targetId && savedId) return targetId === savedId;
  return securityNormalizeNameV55(rowStudentName) === securityNormalizeNameV55(record && record.child_name);
}

function securityTeacherOwnsClassV55(record, session) {
  if (!record || !record.unit || !record.kelas || (!session.nama_terkait && !session.guru_id)) return false;
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iGuru = headers.guru, iGuruId = headers.guru_id, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iGuru, iUnit, iKelas].some(function (i) { return i === undefined; })) return false;
  for (var i = 1; i < rows.length; i++) {
    var type = String(rows[i][iType] || '').trim();
    if (type) continue;
    if (!securityTeacherIdentityMatchesV56(iGuruId === undefined ? '' : rows[i][iGuruId], rows[i][iGuru], session)) continue;
    if (String(rows[i][iUnit] || '').trim() !== String(record.unit || '').trim()) continue;
    if (String(rows[i][iKelas] || '').trim() !== String(record.kelas || '').trim()) continue;
    return true;
  }
  return false;
}

function securityTeacherOwnsStudentRecordV55(record, session) {
  if (!record || !session || (!session.nama_terkait && !session.guru_id)) return false;
  if (String(record.type || '').trim() === 'Absensi' &&
      String(record.attendance_type || '') === 'guru' &&
      !record.child_name) {
    return securityTeacherIdentityMatchesV56(record.guru_id, record.guru, session);
  }
  if (!record.child_name || !securityTeacherOwnsClassV55(record, session)) return false;

  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iChild = headers.child_name, iStudentId = headers.student_id, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iChild, iUnit, iKelas].some(function (i) { return i === undefined; })) return false;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][iType] || '').trim()) continue;
    if (!securityStudentIdentityMatchesV56(iStudentId === undefined ? '' : rows[i][iStudentId], rows[i][iChild], record)) continue;
    if (String(rows[i][iUnit] || '').trim() !== String(record.unit || '').trim()) continue;
    if (String(rows[i][iKelas] || '').trim() !== String(record.kelas || '').trim()) continue;
    return true;
  }
  return false;
}

function securityTeacherAssignedClassesV55(session) {
  var classes = {};
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return classes;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iGuru = headers.guru, iGuruId = headers.guru_id, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iGuru, iUnit, iKelas].some(function (i) { return i === undefined; })) return classes;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][iType] || '').trim()) continue;
    if (!securityTeacherIdentityMatchesV56(iGuruId === undefined ? '' : rows[i][iGuruId], rows[i][iGuru], session)) continue;
    var unit = String(rows[i][iUnit] || '').trim();
    var kelas = String(rows[i][iKelas] || '').trim();
    if (unit && kelas) classes[unit + '|' + kelas] = true;
  }
  return classes;
}

function securityFilterTeacherDataV55(state, session) {
  var assigned = securityTeacherAssignedClassesV55(session);
  var allowedStudents = {};
  var allowedStudentIds = {};
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (sheet && sheet.getLastRow() > 1) {
    var rows = sheet.getDataRange().getValues();
    var headers = securityHeaderMapV55(rows[0]);
    var iType = headers.type, iChild = headers.child_name, iStudentId = headers.student_id, iUnit = headers.unit, iKelas = headers.kelas;
    if ([iType, iChild, iUnit, iKelas].every(function (i) { return i !== undefined; })) {
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][iType] || '').trim()) continue;
        var classKey = String(rows[i][iUnit] || '').trim() + '|' + String(rows[i][iKelas] || '').trim();
        var child = securityNormalizeNameV55(rows[i][iChild]);
        var studentId = iStudentId === undefined ? '' : String(rows[i][iStudentId] || '').trim();
        if (assigned[classKey] && studentId) allowedStudentIds[studentId] = true;
        else if (assigned[classKey] && child) allowedStudents[child] = true;
      }
    }
  }
  state.data = (state.data || []).filter(function (row) {
    var type = String(row.type || '').trim();
    if (type.indexOf('Master') === 0 || type === 'Aturan Poin') return true;
    if (type === '' && row.guru) {
      return securityTeacherIdentityMatchesV56(row.guru_id, row.guru, session);
    }
    if (!row.unit || !row.kelas) return false;
    return !!assigned[String(row.unit).trim() + '|' + String(row.kelas).trim()];
  });
  state.fotoSantri = (state.fotoSantri || []).filter(function (row) {
    var id = String(row.student_id || '').trim();
    return id ? !!allowedStudentIds[id] : !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  state.pencapaian = (state.pencapaian || []).filter(function (row) {
    var id = String(row.student_id || '').trim();
    return id ? !!allowedStudentIds[id] : !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  return state;
}

function securityTeacherOwnsExistingRecordV55(sheetName, record, session) {
  if (!record || !session || (!session.nama_terkait && !session.guru_id)) return false;
  var targetId = String(record.record_id || record.__backendId || '');
  if (!targetId) return false;
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var idIndex = headers.record_id;
  if (idIndex === undefined) return false;
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][idIndex] || '') !== targetId) continue;
    var saved = {};
    rows[0].forEach(function (h, j) { saved[String(h)] = rows[i][j]; });
    if (sheetName === 'AbsensiGuru') {
      return securityTeacherIdentityMatchesV56(saved.guru_id, saved.guru, session);
    }
    if (String(sheetName) !== 'Data') return false;
    return securityTeacherCanWriteDataV55(saved) &&
      securityTeacherOwnsStudentRecordV55(saved, session);
  }
  return false;
}

function securityTeacherSanitizeAttendanceRatesV55(record, session) {
  var copy = Object.assign({}, record || {});
  var positionCount = 0;
  var rates = {
    'Wali PAUDQU': 30000,
    'Pendamping PAUDQU': 20000,
    'TKQ': 20000,
    'TPQ': 20000,
    'RTQ': 20000,
    'Bimbel': 10000
  };
  var unitByRole = {
    'Wali PAUDQU': 'PAUDQU',
    'Pendamping PAUDQU': 'PAUDQU',
    'TKQ': 'TKQ',
    'TPQ': 'TPQ',
    'RTQ': 'RTQ',
    'Bimbel': 'Bimbel'
  };
  var assigned = securityTeacherAssignedClassesV55(session);

  function teacherAssignedToUnit(unit, kelas) {
    return Object.keys(assigned).some(function (key) {
      var parts = key.split('|');
      return parts[0] === unit && (!kelas || parts[1] === kelas);
    });
  }

  function teacherExists(name) {
    var wanted = securityNormalizeNameV55(name);
    if (!wanted) return false;
    var sheet = securityAccountSheetV55();
    var rows = sheet.getDataRange().getValues();
    if (rows.length <= 1) return false;
    var h = securityHeaderMapV55(rows[0]);
    if (h.role === undefined) return false;
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][h.role] || '').trim().toLowerCase() !== 'guru') continue;
      var linkedName = h.nama_terkait === undefined ? '' : String(rows[i][h.nama_terkait] || '').trim();
      var username = h.username === undefined ? '' : String(rows[i][h.username] || '').trim();
      if (securityNormalizeNameV55(linkedName || username) === wanted) return true;
    }
    return false;
  }

  function validateReplacementTarget(targetKey, role) {
    var target = String(copy[targetKey] || '').trim();
    if (!role) {
      if (target) throw new Error('Nama guru pengganti dikirim tanpa peran pengganti.');
      return;
    }
    if (!target || !teacherExists(target)) {
      throw new Error('Guru yang digantikan tidak ditemukan pada daftar akun Guru.');
    }
    if (securityNormalizeNameV55(target) === securityNormalizeNameV55(session.nama_terkait || session.username)) {
      throw new Error('Guru tidak dapat mencatat dirinya sendiri sebagai guru yang digantikan.');
    }
  }

  function validatePosition(roleKey, classKey, rateKey, studentCountKey, isReplacement) {
    var role = String(copy[roleKey] || '').trim();
    var suppliedRate = Number(copy[rateKey]) || 0;
    if (!role) {
      if (suppliedRate !== 0) throw new Error('Tarif dikirim tanpa peran yang sah.');
      copy[rateKey] = 0;
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(rates, role)) {
      throw new Error('Peran absensi tidak terdaftar: ' + role);
    }
    var expected = rates[role];
    if (!isReplacement) {
      positionCount++;
      var unit = unitByRole[role];
      if (role === 'Bimbel') {
        if (!teacherAssignedToUnit(unit, '')) throw new Error('Guru tidak ditugaskan pada unit Bimbel.');
      } else {
        var className = String(copy[classKey] || '').trim();
        if (['A', 'B', 'C'].indexOf(className) === -1) {
          throw new Error('Kelas untuk posisi ' + role + ' tidak valid.');
        }
        if (!teacherAssignedToUnit(unit, className)) {
          throw new Error('Posisi ' + role + ' ' + className + ' bukan kelas tugas akun Guru ini.');
        }
      }
    }
    if (!isReplacement && role === 'Bimbel') {
      var count = Number(copy[studentCountKey] || 1);
      if (!Number.isInteger(count) || count < 1 || count > 50) {
        throw new Error('Jumlah murid Bimbel harus 1 sampai 50.');
      }
      copy[studentCountKey] = count;
      expected = expected * count;
      copy[classKey] = '';
    }
    copy[rateKey] = expected;
  }

  for (var i = 1; i <= 4; i++) {
    validatePosition('posisi_' + i + '_peran', 'posisi_' + i + '_kelas',
      'posisi_' + i + '_tarif', 'posisi_' + i + '_murid', false);
  }
  if (positionCount > 2) throw new Error('Maksimal dua posisi utama per sesi.');
  var replacementRole1 = String(copy.pengganti_peran || '').trim();
  var replacementRole2 = String(copy.pengganti_2_peran || '').trim();
  validateReplacementTarget('pengganti_untuk', replacementRole1);
  validatePosition('pengganti_peran', 'pengganti_kelas', 'pengganti_tarif', 'pengganti_murid', true);
  validateReplacementTarget('pengganti_2_untuk', replacementRole2);
  validatePosition('pengganti_2_peran', 'pengganti_2_kelas', 'pengganti_2_tarif', 'pengganti_2_murid', true);
  return copy;
}
function securityPrepareDataRecordV55(sheetName, record, session) {
  var copy = Object.assign({}, record || {});
  if (sheetName === 'Data' && session.role === 'guru') {
    if (!securityTeacherCanWriteDataV55(copy)) return null;
    if (copy.type !== 'Absensi') copy.guru = session.nama_terkait || session.username;
    else if (copy.attendance_type === 'guru') copy.guru = session.nama_terkait || session.username;
    if (session.guru_id) copy.guru_id = session.guru_id;
  }
  if (['KeuanganSantri', 'BukuKas'].indexOf(sheetName) > -1) copy.input_by = session.username;
  return copy;
}

function securitySafeAppStateV55(payload, session) {
  var role = session.role;
  var children = securityNormalizeChildrenV55(session.nama_terkait);
  var linkedStudentIds = String(session.student_ids || '').split(',').map(function(id) { return id.trim(); }).filter(Boolean);
  var safePayload = Object.assign({}, payload, {
    role: role,
    names: role === 'wali' ? (children.length ? children : ['__NO_LINKED_STUDENT__']) : [],
    student_ids: role === 'wali' ? linkedStudentIds.join(',') : '',
    guru: role === 'guru' ? (session.nama_terkait || session.username) : '',
    guru_id: role === 'guru' ? String(session.guru_id || '') : ''
  });
  var state = getAllAppState(safePayload);

  if (role === 'wali') {
    var allowed = {}, allowedIds = {};
    children.forEach(function (name) { allowed[name] = true; });
    linkedStudentIds.forEach(function (id) { allowedIds[id] = true; });
    function isLinkedStudent(row) {
      var id = String(row.student_id || '').trim();
      if (id && linkedStudentIds.length) return !!allowedIds[id];
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    }
    state.data = (state.data || []).filter(isLinkedStudent);
    state.keuSantri = (state.keuSantri || []).filter(isLinkedStudent);
    state.fotoSantri = (state.fotoSantri || []).filter(isLinkedStudent);
    state.pencapaian = (state.pencapaian || []).filter(isLinkedStudent);
    state.bukuKas = [];
    state.absensiGuru = [];
    state.logAktivitas = [];
    state.kontakWali = {};
  }
  return state;
}

function secureHandleRequestV55(e, method) {
  try {
    var payload = {};
    if (e && e.postData && e.postData.contents) {
      payload = JSON.parse(e.postData.contents);
    } else if (e && e.parameter) {
      payload = e.parameter;
    }
    var action = String(payload.action || '');

    if (String(method || 'POST').toUpperCase() === 'GET' && action !== 'ping') {
      return securityJsonV55({ error: 'METHOD_NOT_ALLOWED', message: 'Gunakan POST untuk tindakan aplikasi.' });
    }

    if (action === 'ping') {
      return securityJsonV55({ ok: true, backendVersion: '5.5-secure', time: new Date().toISOString() });
    }
    if (action === 'login') {
      return securityJsonV55(securityLoginV55(payload.username, payload.password));
    }

    var session = securityValidateSessionV55(payload.token);
    if (!session) {
      return securityJsonV55({ error: 'SESSION_INVALID', message: 'Sesi tidak valid atau kedaluwarsa. Silakan login ulang.' });
    }

    var result;
    switch (action) {
      case 'logout':
        securityDestroySessionV55(payload.token);
        result = { sukses: true };
        break;

      case 'getAllAppState':
        result = securitySafeAppStateV55(payload, session);
        if (session.role === 'guru') result = securityFilterTeacherDataV55(result, session);
        break;

      case 'saveSheetData': {
        var sheetName = String(payload.sheetName || '');
        if (sheetName === 'AbsensiGuru' || !securityAllowedSheetsV55(action, sheetName, session.role)) return securityJsonV55(securityRoleErrorV55());
        var record = securityPrepareDataRecordV55(sheetName, payload.record, session);
        if (!record) return securityJsonV55(securityRoleErrorV55());
        if (session.role === 'guru' && sheetName === 'Data' && !securityTeacherOwnsStudentRecordV55(record, session)) return securityJsonV55(securityRoleErrorV55());
        result = saveSheetData(sheetName, record);
        break;
      }

      case 'saveBatch': {
        var batchSheet = String(payload.sheetName || '');
        if (batchSheet === 'AbsensiGuru' || !securityAllowedSheetsV55(action, batchSheet, session.role)) return securityJsonV55(securityRoleErrorV55());
        var inputRecords = Array.isArray(payload.records) ? payload.records : [];
        var preparedRecords = [];
        for (var b = 0; b < inputRecords.length; b++) {
          var prepared = securityPrepareDataRecordV55(batchSheet, inputRecords[b], session);
          if (!prepared) return securityJsonV55(securityRoleErrorV55());
          if (session.role === 'guru' && batchSheet === 'Data' && !securityTeacherOwnsStudentRecordV55(prepared, session)) return securityJsonV55(securityRoleErrorV55());
          preparedRecords.push(prepared);
        }
        result = saveBatchData(batchSheet, preparedRecords);
        break;
      }

      case 'updateSheetData': {
        var updateSheet = String(payload.sheetName || '');
        if (updateSheet === 'AbsensiGuru' || !securityAllowedSheetsV55(action, updateSheet, session.role)) return securityJsonV55(securityRoleErrorV55());
        if (session.role === 'guru' && !securityTeacherOwnsExistingRecordV55(updateSheet, payload.record, session)) {
          return securityJsonV55(securityRoleErrorV55());
        }
        var updateRecord = securityPrepareDataRecordV55(updateSheet, payload.record, session);
        if (!updateRecord) return securityJsonV55(securityRoleErrorV55());
        if (session.role === 'guru' && updateSheet === 'Data' && !securityTeacherOwnsStudentRecordV55(updateRecord, session)) return securityJsonV55(securityRoleErrorV55());
        result = updateSheetData(updateSheet, updateRecord);
        break;
      }

      case 'deleteSheetData': {
        var deleteSheet = String(payload.sheetName || '');
        if (!securityAllowedSheetsV55(action, deleteSheet, session.role)) return securityJsonV55(securityRoleErrorV55());
        if (session.role === 'guru' && !securityTeacherOwnsExistingRecordV55(deleteSheet, payload.record, session)) {
          return securityJsonV55(securityRoleErrorV55());
        }
        var deleteRecord = Object.assign({}, payload.record || {});
        if (['KeuanganSantri', 'BukuKas'].indexOf(deleteSheet) > -1) deleteRecord.deleted_by = session.username;
        result = deleteSheetData(deleteSheet, deleteRecord);
        break;
      }

      case 'uploadFoto':
        if (!securityRequireRoleV55(session, ['bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = uploadFoto(payload);
        break;

      case 'logAktivitas':
        if (!securityRequireRoleV55(session, ['bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        result = logAktivitas(Object.assign({}, payload, { user: session.username }));
        break;

      case 'simpanAbsenGuru': {
        if (!securityRequireRoleV55(session, ['bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var absenPayload = Object.assign({}, payload, { record: Object.assign({}, payload.record || {}) });
        if (session.role === 'guru') {
          absenPayload.record.guru = session.nama_terkait || session.username;
          delete absenPayload.record.force_override;
        }
        if (session.role === 'guru') {
          try { absenPayload.record = securityTeacherSanitizeAttendanceRatesV55(absenPayload.record, session); }
          catch (validationError) { return securityJsonV55({ error: 'ATTENDANCE_RATE_INVALID', message: validationError.message }); }
        }
        absenPayload.record.input_by = session.username;
        result = simpanAbsenGuru(absenPayload);
        break;
      }

      case 'updateAbsenGuru': {
        if (!securityRequireRoleV55(session, ['bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var updateAbsenPayload = Object.assign({}, payload, { record: Object.assign({}, payload.record || {}) });
        if (session.role === 'guru') {
          if (!securityTeacherOwnsExistingRecordV55('AbsensiGuru', updateAbsenPayload.record, session)) {
            return securityJsonV55(securityRoleErrorV55());
          }
          updateAbsenPayload.record.guru = session.nama_terkait || session.username;
          delete updateAbsenPayload.record.force_override;
        }
        if (session.role === 'guru') {
          try { updateAbsenPayload.record = securityTeacherSanitizeAttendanceRatesV55(updateAbsenPayload.record, session); }
          catch (validationError) { return securityJsonV55({ error: 'ATTENDANCE_RATE_INVALID', message: validationError.message }); }
        }
        updateAbsenPayload.record.input_by = session.username;
        result = updateAbsenGuru(updateAbsenPayload);
        break;
      }

      case 'getKalenderGuru': {
        if (!securityRequireRoleV55(session, ['bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var kalenderPayload = Object.assign({}, payload);
        if (session.role === 'guru') {
          kalenderPayload.guru = session.nama_terkait || session.username;
          kalenderPayload.guru_id = session.guru_id || '';
        }
        result = getKalenderGuru(kalenderPayload);
        break;
      }

      case 'getRekapGaji':
        if (!securityRequireRoleV55(session, ['bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = getRekapGaji(payload);
        break;

      case 'getAuditKeuangan':
        if (!securityRequireRoleV55(session, ['bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = getAuditKeuangan({ limit: Math.min(200, Math.max(1, Number(payload.limit) || 100)) });
        break;

      default:
        result = { error: 'UNKNOWN_ACTION', message: 'Tindakan tidak dikenal.' };
    }

    return securityJsonV55(result);
  } catch (err) {
    console.error('RQ An-Nuur backend v5.5:', err && err.stack ? err.stack : err);
    return securityJsonV55({
      error: 'BACKEND_ERROR',
      message: 'Terjadi kesalahan backend. Silakan coba lagi atau hubungi administrator.'
    });
  }
}