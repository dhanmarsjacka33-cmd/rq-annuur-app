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
      role: String(data[i][iRole] || '').trim().toLowerCase(),
      nama_terkait: iName === undefined ? '' : String(data[i][iName] || '').trim(),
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
  if (!account || ['admin', 'bendahara', 'guru', 'wali'].indexOf(account.role) === -1) {
    props.deleteProperty(key);
    return null;
  }
  return {
    username: account.username,
    role: account.role,
    nama_terkait: account.nama_terkait || '',
    created: Number(saved.created)
  };
}

function securityLoginV55(username, password) {
  var account = securityAccountByUsernameV55(username);
  if (!account) {
    return { sukses: false, pesan: 'Username atau password salah.' };
  }
  if (['admin', 'bendahara', 'guru', 'wali'].indexOf(account.role) === -1) {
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
  var financeRoles = ['admin', 'bendahara'];
  var teachingRoles = ['admin', 'bendahara', 'guru'];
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

function securityTeacherOwnsClassV55(record, session) {
  if (!record || !record.unit || !record.kelas || !session.nama_terkait) return false;
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iGuru = headers.guru, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iGuru, iUnit, iKelas].some(function (i) { return i === undefined; })) return false;
  var teacher = securityNormalizeNameV55(session.nama_terkait);
  for (var i = 1; i < rows.length; i++) {
    var type = String(rows[i][iType] || '').trim();
    if (type) continue;
    if (securityNormalizeNameV55(rows[i][iGuru]) !== teacher) continue;
    if (String(rows[i][iUnit] || '').trim() !== String(record.unit || '').trim()) continue;
    if (String(rows[i][iKelas] || '').trim() !== String(record.kelas || '').trim()) continue;
    return true;
  }
  return false;
}

function securityTeacherOwnsStudentRecordV55(record, session) {
  if (!record || !session || !session.nama_terkait) return false;
  if (String(record.type || '').trim() === 'Absensi' &&
      String(record.attendance_type || '') === 'guru' &&
      !record.child_name) {
    return securityNormalizeNameV55(record.guru) === securityNormalizeNameV55(session.nama_terkait);
  }
  if (!record.child_name || !securityTeacherOwnsClassV55(record, session)) return false;

  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iChild = headers.child_name, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iChild, iUnit, iKelas].some(function (i) { return i === undefined; })) return false;
  var targetName = securityNormalizeNameV55(record.child_name);
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][iType] || '').trim()) continue;
    if (securityNormalizeNameV55(rows[i][iChild]) !== targetName) continue;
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
  var iType = headers.type, iGuru = headers.guru, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iGuru, iUnit, iKelas].some(function (i) { return i === undefined; })) return classes;
  var teacher = securityNormalizeNameV55(session.nama_terkait);
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][iType] || '').trim()) continue;
    if (securityNormalizeNameV55(rows[i][iGuru]) !== teacher) continue;
    var unit = String(rows[i][iUnit] || '').trim();
    var kelas = String(rows[i][iKelas] || '').trim();
    if (unit && kelas) classes[unit + '|' + kelas] = true;
  }
  return classes;
}

function securityFilterTeacherDataV55(state, session) {
  var assigned = securityTeacherAssignedClassesV55(session);
  var teacherName = securityNormalizeNameV55(session.nama_terkait);
  var allowedStudents = {};
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (sheet && sheet.getLastRow() > 1) {
    var rows = sheet.getDataRange().getValues();
    var headers = securityHeaderMapV55(rows[0]);
    var iType = headers.type, iChild = headers.child_name, iUnit = headers.unit, iKelas = headers.kelas;
    if ([iType, iChild, iUnit, iKelas].every(function (i) { return i !== undefined; })) {
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][iType] || '').trim()) continue;
        var classKey = String(rows[i][iUnit] || '').trim() + '|' + String(rows[i][iKelas] || '').trim();
        var child = securityNormalizeNameV55(rows[i][iChild]);
        if (assigned[classKey] && child) allowedStudents[child] = true;
      }
    }
  }
  state.data = (state.data || []).filter(function (row) {
    var type = String(row.type || '').trim();
    if (type.indexOf('Master') === 0 || type === 'Aturan Poin') return true;
    if (type === '' && row.guru) {
      return securityNormalizeNameV55(row.guru) === teacherName;
    }
    if (!row.unit || !row.kelas) return false;
    return !!assigned[String(row.unit).trim() + '|' + String(row.kelas).trim()];
  });
  state.fotoSantri = (state.fotoSantri || []).filter(function (row) {
    return !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  state.pencapaian = (state.pencapaian || []).filter(function (row) {
    return !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  return state;
}

function securityTeacherOwnsExistingRecordV55(sheetName, record, session) {
  if (!record || !session || !session.nama_terkait) return false;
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
      return securityNormalizeNameV55(saved.guru) === securityNormalizeNameV55(session.nama_terkait);
    }
    if (String(sheetName) !== 'Data') return false;
    return securityTeacherCanWriteDataV55(saved) &&
      securityTeacherOwnsStudentRecordV55(saved, session);
  }
  return false;
}

function securityTeacherSanitizeAttendanceRatesV55(record) {
  var copy = Object.assign({}, record || {});
  var rates = {
    'Wali PAUDQU': 30000,
    'Pendamping PAUDQU': 20000,
    'TKQ': 20000,
    'TPQ': 20000,
    'RTQ': 20000,
    'Bimbel': 10000
  };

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
    if (!isReplacement && role === 'Bimbel') {
      var count = Number(copy[studentCountKey] || 1);
      if (!Number.isInteger(count) || count < 1 || count > 50) {
        throw new Error('Jumlah murid Bimbel harus 1 sampai 50.');
      }
      copy[studentCountKey] = count;
      expected = expected * count;
      copy[classKey] = '';
    } else if (!isReplacement) {
      var className = String(copy[classKey] || '').trim();
      if (['A', 'B', 'C'].indexOf(className) === -1) {
        throw new Error('Kelas untuk posisi ' + role + ' tidak valid.');
      }
    }
    copy[rateKey] = expected;
  }

  for (var i = 1; i <= 4; i++) {
    validatePosition('posisi_' + i + '_peran', 'posisi_' + i + '_kelas',
      'posisi_' + i + '_tarif', 'posisi_' + i + '_murid', false);
  }
  validatePosition('pengganti_peran', 'pengganti_kelas', 'pengganti_tarif', 'pengganti_murid', true);
  validatePosition('pengganti_2_peran', 'pengganti_2_kelas', 'pengganti_2_tarif', 'pengganti_2_murid', true);
  return copy;
}

function securityPrepareDataRecordV55(sheetName, record, session) {
  var copy = Object.assign({}, record || {});
  if (sheetName === 'Data' && session.role === 'guru') {
    if (!securityTeacherCanWriteDataV55(copy)) return null;
    if (copy.type !== 'Absensi') copy.guru = session.nama_terkait || session.username;
    else if (copy.attendance_type === 'guru') copy.guru = session.nama_terkait || session.username;
  }
  if (['KeuanganSantri', 'BukuKas'].indexOf(sheetName) > -1) copy.input_by = session.username;
  return copy;
}

function securitySafeAppStateV55(payload, session) {
  var role = session.role;
  var children = securityNormalizeChildrenV55(session.nama_terkait);
  var safePayload = Object.assign({}, payload, {
    role: role,
    names: role === 'wali' ? (children.length ? children : ['__NO_LINKED_STUDENT__']) : [],
    guru: role === 'guru' ? (session.nama_terkait || session.username) : ''
  });
  var state = getAllAppState(safePayload);

  if (role === 'wali') {
    var allowed = {};
    children.forEach(function (name) { allowed[name] = true; });
    state.data = (state.data || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.keuSantri = (state.keuSantri || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.fotoSantri = (state.fotoSantri || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.pencapaian = (state.pencapaian || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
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
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = uploadFoto(payload);
        break;

      case 'logAktivitas':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        result = logAktivitas(Object.assign({}, payload, { user: session.username }));
        break;

      case 'simpanAbsenGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var absenPayload = Object.assign({}, payload, { record: Object.assign({}, payload.record || {}) });
        if (session.role === 'guru') {
          absenPayload.record.guru = session.nama_terkait || session.username;
          delete absenPayload.record.force_override;
        }
        if (session.role === 'guru') {
          try { absenPayload.record = securityTeacherSanitizeAttendanceRatesV55(absenPayload.record); }
          catch (validationError) { return securityJsonV55({ error: 'ATTENDANCE_RATE_INVALID', message: validationError.message }); }
        }
        absenPayload.record.input_by = session.username;
        result = simpanAbsenGuru(absenPayload);
        break;
      }

      case 'updateAbsenGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var updateAbsenPayload = Object.assign({}, payload, { record: Object.assign({}, payload.record || {}) });
        if (session.role === 'guru') {
          if (!securityTeacherOwnsExistingRecordV55('AbsensiGuru', updateAbsenPayload.record, session)) {
            return securityJsonV55(securityRoleErrorV55());
          }
          updateAbsenPayload.record.guru = session.nama_terkait || session.username;
          delete updateAbsenPayload.record.force_override;
        }
        if (session.role === 'guru') {
          try { updateAbsenPayload.record = securityTeacherSanitizeAttendanceRatesV55(updateAbsenPayload.record); }
          catch (validationError) { return securityJsonV55({ error: 'ATTENDANCE_RATE_INVALID', message: validationError.message }); }
        }
        updateAbsenPayload.record.input_by = session.username;
        result = updateAbsenGuru(updateAbsenPayload);
        break;
      }

      case 'getKalenderGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var kalenderPayload = Object.assign({}, payload);
        if (session.role === 'guru') kalenderPayload.guru = session.nama_terkait || session.username;
        result = getKalenderGuru(kalenderPayload);
        break;
      }

      case 'getRekapGaji':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = getRekapGaji(payload);
        break;

      case 'getAuditKeuangan':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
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
 + rounds + '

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
  if (!account || ['admin', 'bendahara', 'guru', 'wali'].indexOf(account.role) === -1) {
    props.deleteProperty(key);
    return null;
  }
  return {
    username: account.username,
    role: account.role,
    nama_terkait: account.nama_terkait || '',
    created: Number(saved.created)
  };
}

function securityLoginV55(username, password) {
  var account = securityAccountByUsernameV55(username);
  if (!account) {
    return { sukses: false, pesan: 'Username atau password salah.' };
  }
  if (['admin', 'bendahara', 'guru', 'wali'].indexOf(account.role) === -1) {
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
  var financeRoles = ['admin', 'bendahara'];
  var teachingRoles = ['admin', 'bendahara', 'guru'];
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

function securityTeacherOwnsClassV55(record, session) {
  if (!record || !record.unit || !record.kelas || !session.nama_terkait) return false;
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iGuru = headers.guru, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iGuru, iUnit, iKelas].some(function (i) { return i === undefined; })) return false;
  var teacher = securityNormalizeNameV55(session.nama_terkait);
  for (var i = 1; i < rows.length; i++) {
    var type = String(rows[i][iType] || '').trim();
    if (type) continue;
    if (securityNormalizeNameV55(rows[i][iGuru]) !== teacher) continue;
    if (String(rows[i][iUnit] || '').trim() !== String(record.unit || '').trim()) continue;
    if (String(rows[i][iKelas] || '').trim() !== String(record.kelas || '').trim()) continue;
    return true;
  }
  return false;
}

function securityTeacherOwnsStudentRecordV55(record, session) {
  if (!record || !session || !session.nama_terkait) return false;
  if (String(record.type || '').trim() === 'Absensi' &&
      String(record.attendance_type || '') === 'guru' &&
      !record.child_name) {
    return securityNormalizeNameV55(record.guru) === securityNormalizeNameV55(session.nama_terkait);
  }
  if (!record.child_name || !securityTeacherOwnsClassV55(record, session)) return false;

  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iChild = headers.child_name, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iChild, iUnit, iKelas].some(function (i) { return i === undefined; })) return false;
  var targetName = securityNormalizeNameV55(record.child_name);
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][iType] || '').trim()) continue;
    if (securityNormalizeNameV55(rows[i][iChild]) !== targetName) continue;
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
  var iType = headers.type, iGuru = headers.guru, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iGuru, iUnit, iKelas].some(function (i) { return i === undefined; })) return classes;
  var teacher = securityNormalizeNameV55(session.nama_terkait);
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][iType] || '').trim()) continue;
    if (securityNormalizeNameV55(rows[i][iGuru]) !== teacher) continue;
    var unit = String(rows[i][iUnit] || '').trim();
    var kelas = String(rows[i][iKelas] || '').trim();
    if (unit && kelas) classes[unit + '|' + kelas] = true;
  }
  return classes;
}

function securityFilterTeacherDataV55(state, session) {
  var assigned = securityTeacherAssignedClassesV55(session);
  var teacherName = securityNormalizeNameV55(session.nama_terkait);
  var allowedStudents = {};
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (sheet && sheet.getLastRow() > 1) {
    var rows = sheet.getDataRange().getValues();
    var headers = securityHeaderMapV55(rows[0]);
    var iType = headers.type, iChild = headers.child_name, iUnit = headers.unit, iKelas = headers.kelas;
    if ([iType, iChild, iUnit, iKelas].every(function (i) { return i !== undefined; })) {
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][iType] || '').trim()) continue;
        var classKey = String(rows[i][iUnit] || '').trim() + '|' + String(rows[i][iKelas] || '').trim();
        var child = securityNormalizeNameV55(rows[i][iChild]);
        if (assigned[classKey] && child) allowedStudents[child] = true;
      }
    }
  }
  state.data = (state.data || []).filter(function (row) {
    var type = String(row.type || '').trim();
    if (type.indexOf('Master') === 0 || type === 'Aturan Poin') return true;
    if (type === '' && row.guru) {
      return securityNormalizeNameV55(row.guru) === teacherName;
    }
    if (!row.unit || !row.kelas) return false;
    return !!assigned[String(row.unit).trim() + '|' + String(row.kelas).trim()];
  });
  state.fotoSantri = (state.fotoSantri || []).filter(function (row) {
    return !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  state.pencapaian = (state.pencapaian || []).filter(function (row) {
    return !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  return state;
}

function securityTeacherOwnsExistingRecordV55(sheetName, record, session) {
  if (!record || !session || !session.nama_terkait) return false;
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
      return securityNormalizeNameV55(saved.guru) === securityNormalizeNameV55(session.nama_terkait);
    }
    if (String(sheetName) !== 'Data') return false;
    return securityTeacherCanWriteDataV55(saved) &&
      securityTeacherOwnsStudentRecordV55(saved, session);
  }
  return false;
}

function securityTeacherSanitizeAttendanceRatesV55(record) {
  var copy = Object.assign({}, record || {});
  var rates = {
    'Wali PAUDQU': 30000,
    'Pendamping PAUDQU': 20000,
    'TKQ': 20000,
    'TPQ': 20000,
    'RTQ': 20000,
    'Bimbel': 10000
  };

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
    if (!isReplacement && role === 'Bimbel') {
      var count = Number(copy[studentCountKey] || 1);
      if (!Number.isInteger(count) || count < 1 || count > 50) {
        throw new Error('Jumlah murid Bimbel harus 1 sampai 50.');
      }
      copy[studentCountKey] = count;
      expected = expected * count;
      copy[classKey] = '';
    } else if (!isReplacement) {
      var className = String(copy[classKey] || '').trim();
      if (['A', 'B', 'C'].indexOf(className) === -1) {
        throw new Error('Kelas untuk posisi ' + role + ' tidak valid.');
      }
    }
    copy[rateKey] = expected;
  }

  for (var i = 1; i <= 4; i++) {
    validatePosition('posisi_' + i + '_peran', 'posisi_' + i + '_kelas',
      'posisi_' + i + '_tarif', 'posisi_' + i + '_murid', false);
  }
  validatePosition('pengganti_peran', 'pengganti_kelas', 'pengganti_tarif', 'pengganti_murid', true);
  validatePosition('pengganti_2_peran', 'pengganti_2_kelas', 'pengganti_2_tarif', 'pengganti_2_murid', true);
  return copy;
}

function securityPrepareDataRecordV55(sheetName, record, session) {
  var copy = Object.assign({}, record || {});
  if (sheetName === 'Data' && session.role === 'guru') {
    if (!securityTeacherCanWriteDataV55(copy)) return null;
    if (copy.type !== 'Absensi') copy.guru = session.nama_terkait || session.username;
    else if (copy.attendance_type === 'guru') copy.guru = session.nama_terkait || session.username;
  }
  if (['KeuanganSantri', 'BukuKas'].indexOf(sheetName) > -1) copy.input_by = session.username;
  return copy;
}

function securitySafeAppStateV55(payload, session) {
  var role = session.role;
  var children = securityNormalizeChildrenV55(session.nama_terkait);
  var safePayload = Object.assign({}, payload, {
    role: role,
    names: role === 'wali' ? (children.length ? children : ['__NO_LINKED_STUDENT__']) : [],
    guru: role === 'guru' ? (session.nama_terkait || session.username) : ''
  });
  var state = getAllAppState(safePayload);

  if (role === 'wali') {
    var allowed = {};
    children.forEach(function (name) { allowed[name] = true; });
    state.data = (state.data || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.keuSantri = (state.keuSantri || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.fotoSantri = (state.fotoSantri || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.pencapaian = (state.pencapaian || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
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
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = uploadFoto(payload);
        break;

      case 'logAktivitas':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        result = logAktivitas(Object.assign({}, payload, { user: session.username }));
        break;

      case 'simpanAbsenGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var absenPayload = Object.assign({}, payload, { record: Object.assign({}, payload.record || {}) });
        if (session.role === 'guru') {
          absenPayload.record.guru = session.nama_terkait || session.username;
          delete absenPayload.record.force_override;
        }
        if (session.role === 'guru') {
          try { absenPayload.record = securityTeacherSanitizeAttendanceRatesV55(absenPayload.record); }
          catch (validationError) { return securityJsonV55({ error: 'ATTENDANCE_RATE_INVALID', message: validationError.message }); }
        }
        absenPayload.record.input_by = session.username;
        result = simpanAbsenGuru(absenPayload);
        break;
      }

      case 'updateAbsenGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var updateAbsenPayload = Object.assign({}, payload, { record: Object.assign({}, payload.record || {}) });
        if (session.role === 'guru') {
          if (!securityTeacherOwnsExistingRecordV55('AbsensiGuru', updateAbsenPayload.record, session)) {
            return securityJsonV55(securityRoleErrorV55());
          }
          updateAbsenPayload.record.guru = session.nama_terkait || session.username;
          delete updateAbsenPayload.record.force_override;
        }
        if (session.role === 'guru') {
          try { updateAbsenPayload.record = securityTeacherSanitizeAttendanceRatesV55(updateAbsenPayload.record); }
          catch (validationError) { return securityJsonV55({ error: 'ATTENDANCE_RATE_INVALID', message: validationError.message }); }
        }
        updateAbsenPayload.record.input_by = session.username;
        result = updateAbsenGuru(updateAbsenPayload);
        break;
      }

      case 'getKalenderGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var kalenderPayload = Object.assign({}, payload);
        if (session.role === 'guru') kalenderPayload.guru = session.nama_terkait || session.username;
        result = getKalenderGuru(kalenderPayload);
        break;
      }

      case 'getRekapGaji':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = getRekapGaji(payload);
        break;

      case 'getAuditKeuangan':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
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
 + salt + '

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
  if (!account || ['admin', 'bendahara', 'guru', 'wali'].indexOf(account.role) === -1) {
    props.deleteProperty(key);
    return null;
  }
  return {
    username: account.username,
    role: account.role,
    nama_terkait: account.nama_terkait || '',
    created: Number(saved.created)
  };
}

function securityLoginV55(username, password) {
  var account = securityAccountByUsernameV55(username);
  if (!account) {
    return { sukses: false, pesan: 'Username atau password salah.' };
  }
  if (['admin', 'bendahara', 'guru', 'wali'].indexOf(account.role) === -1) {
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
  var financeRoles = ['admin', 'bendahara'];
  var teachingRoles = ['admin', 'bendahara', 'guru'];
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

function securityTeacherOwnsClassV55(record, session) {
  if (!record || !record.unit || !record.kelas || !session.nama_terkait) return false;
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iGuru = headers.guru, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iGuru, iUnit, iKelas].some(function (i) { return i === undefined; })) return false;
  var teacher = securityNormalizeNameV55(session.nama_terkait);
  for (var i = 1; i < rows.length; i++) {
    var type = String(rows[i][iType] || '').trim();
    if (type) continue;
    if (securityNormalizeNameV55(rows[i][iGuru]) !== teacher) continue;
    if (String(rows[i][iUnit] || '').trim() !== String(record.unit || '').trim()) continue;
    if (String(rows[i][iKelas] || '').trim() !== String(record.kelas || '').trim()) continue;
    return true;
  }
  return false;
}

function securityTeacherOwnsStudentRecordV55(record, session) {
  if (!record || !session || !session.nama_terkait) return false;
  if (String(record.type || '').trim() === 'Absensi' &&
      String(record.attendance_type || '') === 'guru' &&
      !record.child_name) {
    return securityNormalizeNameV55(record.guru) === securityNormalizeNameV55(session.nama_terkait);
  }
  if (!record.child_name || !securityTeacherOwnsClassV55(record, session)) return false;

  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iChild = headers.child_name, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iChild, iUnit, iKelas].some(function (i) { return i === undefined; })) return false;
  var targetName = securityNormalizeNameV55(record.child_name);
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][iType] || '').trim()) continue;
    if (securityNormalizeNameV55(rows[i][iChild]) !== targetName) continue;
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
  var iType = headers.type, iGuru = headers.guru, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iGuru, iUnit, iKelas].some(function (i) { return i === undefined; })) return classes;
  var teacher = securityNormalizeNameV55(session.nama_terkait);
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][iType] || '').trim()) continue;
    if (securityNormalizeNameV55(rows[i][iGuru]) !== teacher) continue;
    var unit = String(rows[i][iUnit] || '').trim();
    var kelas = String(rows[i][iKelas] || '').trim();
    if (unit && kelas) classes[unit + '|' + kelas] = true;
  }
  return classes;
}

function securityFilterTeacherDataV55(state, session) {
  var assigned = securityTeacherAssignedClassesV55(session);
  var teacherName = securityNormalizeNameV55(session.nama_terkait);
  var allowedStudents = {};
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (sheet && sheet.getLastRow() > 1) {
    var rows = sheet.getDataRange().getValues();
    var headers = securityHeaderMapV55(rows[0]);
    var iType = headers.type, iChild = headers.child_name, iUnit = headers.unit, iKelas = headers.kelas;
    if ([iType, iChild, iUnit, iKelas].every(function (i) { return i !== undefined; })) {
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][iType] || '').trim()) continue;
        var classKey = String(rows[i][iUnit] || '').trim() + '|' + String(rows[i][iKelas] || '').trim();
        var child = securityNormalizeNameV55(rows[i][iChild]);
        if (assigned[classKey] && child) allowedStudents[child] = true;
      }
    }
  }
  state.data = (state.data || []).filter(function (row) {
    var type = String(row.type || '').trim();
    if (type.indexOf('Master') === 0 || type === 'Aturan Poin') return true;
    if (type === '' && row.guru) {
      return securityNormalizeNameV55(row.guru) === teacherName;
    }
    if (!row.unit || !row.kelas) return false;
    return !!assigned[String(row.unit).trim() + '|' + String(row.kelas).trim()];
  });
  state.fotoSantri = (state.fotoSantri || []).filter(function (row) {
    return !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  state.pencapaian = (state.pencapaian || []).filter(function (row) {
    return !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  return state;
}

function securityTeacherOwnsExistingRecordV55(sheetName, record, session) {
  if (!record || !session || !session.nama_terkait) return false;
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
      return securityNormalizeNameV55(saved.guru) === securityNormalizeNameV55(session.nama_terkait);
    }
    if (String(sheetName) !== 'Data') return false;
    return securityTeacherCanWriteDataV55(saved) &&
      securityTeacherOwnsStudentRecordV55(saved, session);
  }
  return false;
}

function securityTeacherSanitizeAttendanceRatesV55(record) {
  var copy = Object.assign({}, record || {});
  var rates = {
    'Wali PAUDQU': 30000,
    'Pendamping PAUDQU': 20000,
    'TKQ': 20000,
    'TPQ': 20000,
    'RTQ': 20000,
    'Bimbel': 10000
  };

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
    if (!isReplacement && role === 'Bimbel') {
      var count = Number(copy[studentCountKey] || 1);
      if (!Number.isInteger(count) || count < 1 || count > 50) {
        throw new Error('Jumlah murid Bimbel harus 1 sampai 50.');
      }
      copy[studentCountKey] = count;
      expected = expected * count;
      copy[classKey] = '';
    } else if (!isReplacement) {
      var className = String(copy[classKey] || '').trim();
      if (['A', 'B', 'C'].indexOf(className) === -1) {
        throw new Error('Kelas untuk posisi ' + role + ' tidak valid.');
      }
    }
    copy[rateKey] = expected;
  }

  for (var i = 1; i <= 4; i++) {
    validatePosition('posisi_' + i + '_peran', 'posisi_' + i + '_kelas',
      'posisi_' + i + '_tarif', 'posisi_' + i + '_murid', false);
  }
  validatePosition('pengganti_peran', 'pengganti_kelas', 'pengganti_tarif', 'pengganti_murid', true);
  validatePosition('pengganti_2_peran', 'pengganti_2_kelas', 'pengganti_2_tarif', 'pengganti_2_murid', true);
  return copy;
}

function securityPrepareDataRecordV55(sheetName, record, session) {
  var copy = Object.assign({}, record || {});
  if (sheetName === 'Data' && session.role === 'guru') {
    if (!securityTeacherCanWriteDataV55(copy)) return null;
    if (copy.type !== 'Absensi') copy.guru = session.nama_terkait || session.username;
    else if (copy.attendance_type === 'guru') copy.guru = session.nama_terkait || session.username;
  }
  if (['KeuanganSantri', 'BukuKas'].indexOf(sheetName) > -1) copy.input_by = session.username;
  return copy;
}

function securitySafeAppStateV55(payload, session) {
  var role = session.role;
  var children = securityNormalizeChildrenV55(session.nama_terkait);
  var safePayload = Object.assign({}, payload, {
    role: role,
    names: role === 'wali' ? (children.length ? children : ['__NO_LINKED_STUDENT__']) : [],
    guru: role === 'guru' ? (session.nama_terkait || session.username) : ''
  });
  var state = getAllAppState(safePayload);

  if (role === 'wali') {
    var allowed = {};
    children.forEach(function (name) { allowed[name] = true; });
    state.data = (state.data || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.keuSantri = (state.keuSantri || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.fotoSantri = (state.fotoSantri || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.pencapaian = (state.pencapaian || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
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
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = uploadFoto(payload);
        break;

      case 'logAktivitas':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        result = logAktivitas(Object.assign({}, payload, { user: session.username }));
        break;

      case 'simpanAbsenGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var absenPayload = Object.assign({}, payload, { record: Object.assign({}, payload.record || {}) });
        if (session.role === 'guru') {
          absenPayload.record.guru = session.nama_terkait || session.username;
          delete absenPayload.record.force_override;
        }
        if (session.role === 'guru') {
          try { absenPayload.record = securityTeacherSanitizeAttendanceRatesV55(absenPayload.record); }
          catch (validationError) { return securityJsonV55({ error: 'ATTENDANCE_RATE_INVALID', message: validationError.message }); }
        }
        absenPayload.record.input_by = session.username;
        result = simpanAbsenGuru(absenPayload);
        break;
      }

      case 'updateAbsenGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var updateAbsenPayload = Object.assign({}, payload, { record: Object.assign({}, payload.record || {}) });
        if (session.role === 'guru') {
          if (!securityTeacherOwnsExistingRecordV55('AbsensiGuru', updateAbsenPayload.record, session)) {
            return securityJsonV55(securityRoleErrorV55());
          }
          updateAbsenPayload.record.guru = session.nama_terkait || session.username;
          delete updateAbsenPayload.record.force_override;
        }
        if (session.role === 'guru') {
          try { updateAbsenPayload.record = securityTeacherSanitizeAttendanceRatesV55(updateAbsenPayload.record); }
          catch (validationError) { return securityJsonV55({ error: 'ATTENDANCE_RATE_INVALID', message: validationError.message }); }
        }
        updateAbsenPayload.record.input_by = session.username;
        result = updateAbsenGuru(updateAbsenPayload);
        break;
      }

      case 'getKalenderGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var kalenderPayload = Object.assign({}, payload);
        if (session.role === 'guru') kalenderPayload.guru = session.nama_terkait || session.username;
        result = getKalenderGuru(kalenderPayload);
        break;
      }

      case 'getRekapGaji':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = getRekapGaji(payload);
        break;

      case 'getAuditKeuangan':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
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
 +
    securityPasswordDigestV55(password, salt, rounds);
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
  var parts = stored.split('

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
  if (!account || ['admin', 'bendahara', 'guru', 'wali'].indexOf(account.role) === -1) {
    props.deleteProperty(key);
    return null;
  }
  return {
    username: account.username,
    role: account.role,
    nama_terkait: account.nama_terkait || '',
    created: Number(saved.created)
  };
}

function securityLoginV55(username, password) {
  var account = securityAccountByUsernameV55(username);
  if (!account) {
    return { sukses: false, pesan: 'Username atau password salah.' };
  }
  if (['admin', 'bendahara', 'guru', 'wali'].indexOf(account.role) === -1) {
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
  var financeRoles = ['admin', 'bendahara'];
  var teachingRoles = ['admin', 'bendahara', 'guru'];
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

function securityTeacherOwnsClassV55(record, session) {
  if (!record || !record.unit || !record.kelas || !session.nama_terkait) return false;
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iGuru = headers.guru, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iGuru, iUnit, iKelas].some(function (i) { return i === undefined; })) return false;
  var teacher = securityNormalizeNameV55(session.nama_terkait);
  for (var i = 1; i < rows.length; i++) {
    var type = String(rows[i][iType] || '').trim();
    if (type) continue;
    if (securityNormalizeNameV55(rows[i][iGuru]) !== teacher) continue;
    if (String(rows[i][iUnit] || '').trim() !== String(record.unit || '').trim()) continue;
    if (String(rows[i][iKelas] || '').trim() !== String(record.kelas || '').trim()) continue;
    return true;
  }
  return false;
}

function securityTeacherOwnsStudentRecordV55(record, session) {
  if (!record || !session || !session.nama_terkait) return false;
  if (String(record.type || '').trim() === 'Absensi' &&
      String(record.attendance_type || '') === 'guru' &&
      !record.child_name) {
    return securityNormalizeNameV55(record.guru) === securityNormalizeNameV55(session.nama_terkait);
  }
  if (!record.child_name || !securityTeacherOwnsClassV55(record, session)) return false;

  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iChild = headers.child_name, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iChild, iUnit, iKelas].some(function (i) { return i === undefined; })) return false;
  var targetName = securityNormalizeNameV55(record.child_name);
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][iType] || '').trim()) continue;
    if (securityNormalizeNameV55(rows[i][iChild]) !== targetName) continue;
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
  var iType = headers.type, iGuru = headers.guru, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iGuru, iUnit, iKelas].some(function (i) { return i === undefined; })) return classes;
  var teacher = securityNormalizeNameV55(session.nama_terkait);
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][iType] || '').trim()) continue;
    if (securityNormalizeNameV55(rows[i][iGuru]) !== teacher) continue;
    var unit = String(rows[i][iUnit] || '').trim();
    var kelas = String(rows[i][iKelas] || '').trim();
    if (unit && kelas) classes[unit + '|' + kelas] = true;
  }
  return classes;
}

function securityFilterTeacherDataV55(state, session) {
  var assigned = securityTeacherAssignedClassesV55(session);
  var teacherName = securityNormalizeNameV55(session.nama_terkait);
  var allowedStudents = {};
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (sheet && sheet.getLastRow() > 1) {
    var rows = sheet.getDataRange().getValues();
    var headers = securityHeaderMapV55(rows[0]);
    var iType = headers.type, iChild = headers.child_name, iUnit = headers.unit, iKelas = headers.kelas;
    if ([iType, iChild, iUnit, iKelas].every(function (i) { return i !== undefined; })) {
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][iType] || '').trim()) continue;
        var classKey = String(rows[i][iUnit] || '').trim() + '|' + String(rows[i][iKelas] || '').trim();
        var child = securityNormalizeNameV55(rows[i][iChild]);
        if (assigned[classKey] && child) allowedStudents[child] = true;
      }
    }
  }
  state.data = (state.data || []).filter(function (row) {
    var type = String(row.type || '').trim();
    if (type.indexOf('Master') === 0 || type === 'Aturan Poin') return true;
    if (type === '' && row.guru) {
      return securityNormalizeNameV55(row.guru) === teacherName;
    }
    if (!row.unit || !row.kelas) return false;
    return !!assigned[String(row.unit).trim() + '|' + String(row.kelas).trim()];
  });
  state.fotoSantri = (state.fotoSantri || []).filter(function (row) {
    return !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  state.pencapaian = (state.pencapaian || []).filter(function (row) {
    return !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  return state;
}

function securityTeacherOwnsExistingRecordV55(sheetName, record, session) {
  if (!record || !session || !session.nama_terkait) return false;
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
      return securityNormalizeNameV55(saved.guru) === securityNormalizeNameV55(session.nama_terkait);
    }
    if (String(sheetName) !== 'Data') return false;
    return securityTeacherCanWriteDataV55(saved) &&
      securityTeacherOwnsStudentRecordV55(saved, session);
  }
  return false;
}

function securityTeacherSanitizeAttendanceRatesV55(record) {
  var copy = Object.assign({}, record || {});
  var rates = {
    'Wali PAUDQU': 30000,
    'Pendamping PAUDQU': 20000,
    'TKQ': 20000,
    'TPQ': 20000,
    'RTQ': 20000,
    'Bimbel': 10000
  };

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
    if (!isReplacement && role === 'Bimbel') {
      var count = Number(copy[studentCountKey] || 1);
      if (!Number.isInteger(count) || count < 1 || count > 50) {
        throw new Error('Jumlah murid Bimbel harus 1 sampai 50.');
      }
      copy[studentCountKey] = count;
      expected = expected * count;
      copy[classKey] = '';
    } else if (!isReplacement) {
      var className = String(copy[classKey] || '').trim();
      if (['A', 'B', 'C'].indexOf(className) === -1) {
        throw new Error('Kelas untuk posisi ' + role + ' tidak valid.');
      }
    }
    copy[rateKey] = expected;
  }

  for (var i = 1; i <= 4; i++) {
    validatePosition('posisi_' + i + '_peran', 'posisi_' + i + '_kelas',
      'posisi_' + i + '_tarif', 'posisi_' + i + '_murid', false);
  }
  validatePosition('pengganti_peran', 'pengganti_kelas', 'pengganti_tarif', 'pengganti_murid', true);
  validatePosition('pengganti_2_peran', 'pengganti_2_kelas', 'pengganti_2_tarif', 'pengganti_2_murid', true);
  return copy;
}

function securityPrepareDataRecordV55(sheetName, record, session) {
  var copy = Object.assign({}, record || {});
  if (sheetName === 'Data' && session.role === 'guru') {
    if (!securityTeacherCanWriteDataV55(copy)) return null;
    if (copy.type !== 'Absensi') copy.guru = session.nama_terkait || session.username;
    else if (copy.attendance_type === 'guru') copy.guru = session.nama_terkait || session.username;
  }
  if (['KeuanganSantri', 'BukuKas'].indexOf(sheetName) > -1) copy.input_by = session.username;
  return copy;
}

function securitySafeAppStateV55(payload, session) {
  var role = session.role;
  var children = securityNormalizeChildrenV55(session.nama_terkait);
  var safePayload = Object.assign({}, payload, {
    role: role,
    names: role === 'wali' ? (children.length ? children : ['__NO_LINKED_STUDENT__']) : [],
    guru: role === 'guru' ? (session.nama_terkait || session.username) : ''
  });
  var state = getAllAppState(safePayload);

  if (role === 'wali') {
    var allowed = {};
    children.forEach(function (name) { allowed[name] = true; });
    state.data = (state.data || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.keuSantri = (state.keuSantri || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.fotoSantri = (state.fotoSantri || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.pencapaian = (state.pencapaian || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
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
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = uploadFoto(payload);
        break;

      case 'logAktivitas':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        result = logAktivitas(Object.assign({}, payload, { user: session.username }));
        break;

      case 'simpanAbsenGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var absenPayload = Object.assign({}, payload, { record: Object.assign({}, payload.record || {}) });
        if (session.role === 'guru') {
          absenPayload.record.guru = session.nama_terkait || session.username;
          delete absenPayload.record.force_override;
        }
        if (session.role === 'guru') {
          try { absenPayload.record = securityTeacherSanitizeAttendanceRatesV55(absenPayload.record); }
          catch (validationError) { return securityJsonV55({ error: 'ATTENDANCE_RATE_INVALID', message: validationError.message }); }
        }
        absenPayload.record.input_by = session.username;
        result = simpanAbsenGuru(absenPayload);
        break;
      }

      case 'updateAbsenGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var updateAbsenPayload = Object.assign({}, payload, { record: Object.assign({}, payload.record || {}) });
        if (session.role === 'guru') {
          if (!securityTeacherOwnsExistingRecordV55('AbsensiGuru', updateAbsenPayload.record, session)) {
            return securityJsonV55(securityRoleErrorV55());
          }
          updateAbsenPayload.record.guru = session.nama_terkait || session.username;
          delete updateAbsenPayload.record.force_override;
        }
        if (session.role === 'guru') {
          try { updateAbsenPayload.record = securityTeacherSanitizeAttendanceRatesV55(updateAbsenPayload.record); }
          catch (validationError) { return securityJsonV55({ error: 'ATTENDANCE_RATE_INVALID', message: validationError.message }); }
        }
        updateAbsenPayload.record.input_by = session.username;
        result = updateAbsenGuru(updateAbsenPayload);
        break;
      }

      case 'getKalenderGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var kalenderPayload = Object.assign({}, payload);
        if (session.role === 'guru') kalenderPayload.guru = session.nama_terkait || session.username;
        result = getKalenderGuru(kalenderPayload);
        break;
      }

      case 'getRekapGaji':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = getRekapGaji(payload);
        break;

      case 'getAuditKeuangan':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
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
);

  if (parts.length === 4 && parts[0] === 'V55PBKDF2') {
    var rounds = Number(parts[1]);
    if (!Number.isInteger(rounds) || rounds < 10000 || rounds > 50000 ||
        !/^[a-fA-F0-9]{32}$/.test(parts[2])) {
      return { valid: false, needsUpgrade: false };
    }
    return {
      valid: securityConstantTimeEqualV55(
        securityPasswordDigestV55(supplied, parts[2], rounds),
        parts[3]
      ),
      needsUpgrade: false
    };
  }

  // Format HMAC V55 sementara tetap dapat dibaca selama migrasi.
  if (parts.length === 3 && parts[0] === 'V55') {
    return {
      valid: securityConstantTimeEqualV55(
        securityLegacyPasswordDigestV55(supplied, parts[1]),
        parts[2]
      ),
      needsUpgrade: true
    };
  }

  // Password lama berupa teks biasa hanya diterima sekali, lalu langsung
  // dinaikkan ke PBKDF2 setelah login berhasil.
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
  if (!account || ['admin', 'bendahara', 'guru', 'wali'].indexOf(account.role) === -1) {
    props.deleteProperty(key);
    return null;
  }
  return {
    username: account.username,
    role: account.role,
    nama_terkait: account.nama_terkait || '',
    created: Number(saved.created)
  };
}

function securityLoginV55(username, password) {
  var account = securityAccountByUsernameV55(username);
  if (!account) {
    return { sukses: false, pesan: 'Username atau password salah.' };
  }
  if (['admin', 'bendahara', 'guru', 'wali'].indexOf(account.role) === -1) {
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
  var financeRoles = ['admin', 'bendahara'];
  var teachingRoles = ['admin', 'bendahara', 'guru'];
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

function securityTeacherOwnsClassV55(record, session) {
  if (!record || !record.unit || !record.kelas || !session.nama_terkait) return false;
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iGuru = headers.guru, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iGuru, iUnit, iKelas].some(function (i) { return i === undefined; })) return false;
  var teacher = securityNormalizeNameV55(session.nama_terkait);
  for (var i = 1; i < rows.length; i++) {
    var type = String(rows[i][iType] || '').trim();
    if (type) continue;
    if (securityNormalizeNameV55(rows[i][iGuru]) !== teacher) continue;
    if (String(rows[i][iUnit] || '').trim() !== String(record.unit || '').trim()) continue;
    if (String(rows[i][iKelas] || '').trim() !== String(record.kelas || '').trim()) continue;
    return true;
  }
  return false;
}

function securityTeacherOwnsStudentRecordV55(record, session) {
  if (!record || !session || !session.nama_terkait) return false;
  if (String(record.type || '').trim() === 'Absensi' &&
      String(record.attendance_type || '') === 'guru' &&
      !record.child_name) {
    return securityNormalizeNameV55(record.guru) === securityNormalizeNameV55(session.nama_terkait);
  }
  if (!record.child_name || !securityTeacherOwnsClassV55(record, session)) return false;

  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var rows = sheet.getDataRange().getValues();
  var headers = securityHeaderMapV55(rows[0]);
  var iType = headers.type, iChild = headers.child_name, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iChild, iUnit, iKelas].some(function (i) { return i === undefined; })) return false;
  var targetName = securityNormalizeNameV55(record.child_name);
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][iType] || '').trim()) continue;
    if (securityNormalizeNameV55(rows[i][iChild]) !== targetName) continue;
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
  var iType = headers.type, iGuru = headers.guru, iUnit = headers.unit, iKelas = headers.kelas;
  if ([iType, iGuru, iUnit, iKelas].some(function (i) { return i === undefined; })) return classes;
  var teacher = securityNormalizeNameV55(session.nama_terkait);
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][iType] || '').trim()) continue;
    if (securityNormalizeNameV55(rows[i][iGuru]) !== teacher) continue;
    var unit = String(rows[i][iUnit] || '').trim();
    var kelas = String(rows[i][iKelas] || '').trim();
    if (unit && kelas) classes[unit + '|' + kelas] = true;
  }
  return classes;
}

function securityFilterTeacherDataV55(state, session) {
  var assigned = securityTeacherAssignedClassesV55(session);
  var teacherName = securityNormalizeNameV55(session.nama_terkait);
  var allowedStudents = {};
  var sheet = SpreadsheetApp.openByUrl(SHEET_URL).getSheetByName('Data');
  if (sheet && sheet.getLastRow() > 1) {
    var rows = sheet.getDataRange().getValues();
    var headers = securityHeaderMapV55(rows[0]);
    var iType = headers.type, iChild = headers.child_name, iUnit = headers.unit, iKelas = headers.kelas;
    if ([iType, iChild, iUnit, iKelas].every(function (i) { return i !== undefined; })) {
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][iType] || '').trim()) continue;
        var classKey = String(rows[i][iUnit] || '').trim() + '|' + String(rows[i][iKelas] || '').trim();
        var child = securityNormalizeNameV55(rows[i][iChild]);
        if (assigned[classKey] && child) allowedStudents[child] = true;
      }
    }
  }
  state.data = (state.data || []).filter(function (row) {
    var type = String(row.type || '').trim();
    if (type.indexOf('Master') === 0 || type === 'Aturan Poin') return true;
    if (type === '' && row.guru) {
      return securityNormalizeNameV55(row.guru) === teacherName;
    }
    if (!row.unit || !row.kelas) return false;
    return !!assigned[String(row.unit).trim() + '|' + String(row.kelas).trim()];
  });
  state.fotoSantri = (state.fotoSantri || []).filter(function (row) {
    return !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  state.pencapaian = (state.pencapaian || []).filter(function (row) {
    return !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  return state;
}

function securityTeacherOwnsExistingRecordV55(sheetName, record, session) {
  if (!record || !session || !session.nama_terkait) return false;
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
      return securityNormalizeNameV55(saved.guru) === securityNormalizeNameV55(session.nama_terkait);
    }
    if (String(sheetName) !== 'Data') return false;
    return securityTeacherCanWriteDataV55(saved) &&
      securityTeacherOwnsStudentRecordV55(saved, session);
  }
  return false;
}

function securityTeacherSanitizeAttendanceRatesV55(record) {
  var copy = Object.assign({}, record || {});
  var rates = {
    'Wali PAUDQU': 30000,
    'Pendamping PAUDQU': 20000,
    'TKQ': 20000,
    'TPQ': 20000,
    'RTQ': 20000,
    'Bimbel': 10000
  };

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
    if (!isReplacement && role === 'Bimbel') {
      var count = Number(copy[studentCountKey] || 1);
      if (!Number.isInteger(count) || count < 1 || count > 50) {
        throw new Error('Jumlah murid Bimbel harus 1 sampai 50.');
      }
      copy[studentCountKey] = count;
      expected = expected * count;
      copy[classKey] = '';
    } else if (!isReplacement) {
      var className = String(copy[classKey] || '').trim();
      if (['A', 'B', 'C'].indexOf(className) === -1) {
        throw new Error('Kelas untuk posisi ' + role + ' tidak valid.');
      }
    }
    copy[rateKey] = expected;
  }

  for (var i = 1; i <= 4; i++) {
    validatePosition('posisi_' + i + '_peran', 'posisi_' + i + '_kelas',
      'posisi_' + i + '_tarif', 'posisi_' + i + '_murid', false);
  }
  validatePosition('pengganti_peran', 'pengganti_kelas', 'pengganti_tarif', 'pengganti_murid', true);
  validatePosition('pengganti_2_peran', 'pengganti_2_kelas', 'pengganti_2_tarif', 'pengganti_2_murid', true);
  return copy;
}

function securityPrepareDataRecordV55(sheetName, record, session) {
  var copy = Object.assign({}, record || {});
  if (sheetName === 'Data' && session.role === 'guru') {
    if (!securityTeacherCanWriteDataV55(copy)) return null;
    if (copy.type !== 'Absensi') copy.guru = session.nama_terkait || session.username;
    else if (copy.attendance_type === 'guru') copy.guru = session.nama_terkait || session.username;
  }
  if (['KeuanganSantri', 'BukuKas'].indexOf(sheetName) > -1) copy.input_by = session.username;
  return copy;
}

function securitySafeAppStateV55(payload, session) {
  var role = session.role;
  var children = securityNormalizeChildrenV55(session.nama_terkait);
  var safePayload = Object.assign({}, payload, {
    role: role,
    names: role === 'wali' ? (children.length ? children : ['__NO_LINKED_STUDENT__']) : [],
    guru: role === 'guru' ? (session.nama_terkait || session.username) : ''
  });
  var state = getAllAppState(safePayload);

  if (role === 'wali') {
    var allowed = {};
    children.forEach(function (name) { allowed[name] = true; });
    state.data = (state.data || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.keuSantri = (state.keuSantri || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.fotoSantri = (state.fotoSantri || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
    state.pencapaian = (state.pencapaian || []).filter(function (row) {
      return !!allowed[securityNormalizeNameV55(row.child_name)];
    });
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
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = uploadFoto(payload);
        break;

      case 'logAktivitas':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        result = logAktivitas(Object.assign({}, payload, { user: session.username }));
        break;

      case 'simpanAbsenGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var absenPayload = Object.assign({}, payload, { record: Object.assign({}, payload.record || {}) });
        if (session.role === 'guru') {
          absenPayload.record.guru = session.nama_terkait || session.username;
          delete absenPayload.record.force_override;
        }
        if (session.role === 'guru') {
          try { absenPayload.record = securityTeacherSanitizeAttendanceRatesV55(absenPayload.record); }
          catch (validationError) { return securityJsonV55({ error: 'ATTENDANCE_RATE_INVALID', message: validationError.message }); }
        }
        absenPayload.record.input_by = session.username;
        result = simpanAbsenGuru(absenPayload);
        break;
      }

      case 'updateAbsenGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var updateAbsenPayload = Object.assign({}, payload, { record: Object.assign({}, payload.record || {}) });
        if (session.role === 'guru') {
          if (!securityTeacherOwnsExistingRecordV55('AbsensiGuru', updateAbsenPayload.record, session)) {
            return securityJsonV55(securityRoleErrorV55());
          }
          updateAbsenPayload.record.guru = session.nama_terkait || session.username;
          delete updateAbsenPayload.record.force_override;
        }
        if (session.role === 'guru') {
          try { updateAbsenPayload.record = securityTeacherSanitizeAttendanceRatesV55(updateAbsenPayload.record); }
          catch (validationError) { return securityJsonV55({ error: 'ATTENDANCE_RATE_INVALID', message: validationError.message }); }
        }
        updateAbsenPayload.record.input_by = session.username;
        result = updateAbsenGuru(updateAbsenPayload);
        break;
      }

      case 'getKalenderGuru': {
        if (!securityRequireRoleV55(session, ['admin', 'bendahara', 'guru'])) return securityJsonV55(securityRoleErrorV55());
        var kalenderPayload = Object.assign({}, payload);
        if (session.role === 'guru') kalenderPayload.guru = session.nama_terkait || session.username;
        result = getKalenderGuru(kalenderPayload);
        break;
      }

      case 'getRekapGaji':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
        result = getRekapGaji(payload);
        break;

      case 'getAuditKeuangan':
        if (!securityRequireRoleV55(session, ['admin', 'bendahara'])) return securityJsonV55(securityRoleErrorV55());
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
