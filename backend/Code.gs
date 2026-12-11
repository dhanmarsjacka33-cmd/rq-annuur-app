/* ==========================================================
   RQ AN-NUUR — BACKEND v5.5 SECURE (TERINTEGRASI)
   Basis: v5.4 + perbaikan pencocokan nama santri
   Keamanan: sesi tervalidasi, pembatasan role, hash password PBKDF2
   Peta: utilitas & identitas V56 → skema/API → operasi aplikasi → security → audit/migrasi V57+.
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
  var normalized = securityNormalizeNameV55(name);
  // Alias yang sudah dikonfirmasi pemilik data. Tidak memakai fuzzy matching:
  // hanya dua pasangan ejaan eksplisit ini yang disatukan.
  var confirmedAliases = {
    'al hazyf yusuf firdaus': 'al hazyf yusuf firdaus',
    'alhazyf yusuf firdaus': 'al hazyf yusuf firdaus',
    'muhammad abidzar al ghifari': 'muhammad abidzar al ghifari',
    'muhammad abidzar alghifari': 'muhammad abidzar al ghifari'
  };
  return confirmedAliases[normalized] || normalized;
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
  var allowedContexts = maps.studentContexts[id] || [];
  // Identitas yang telah dikonfirmasi lintas beberapa konteks harus selalu
  // membawa unit DAN kelas. Data tanpa konteks tidak boleh ditempel hanya
  // berdasarkan nama karena dapat mencampur pembayaran/foto orang bernama sama.
  if (allowedContexts.length > 1 && (!unitValue || !classValue)) return '';
  if (unitValue && classValue) {
    var context = unitValue + '|' + classValue;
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
    var hasAttendanceMarker = !!String(r.attendance_type || '').trim() ||
      !!String(r.attendance_status || '').trim();
    var isStudentMaster = !String(r.type || '').trim() &&
      !hasAttendanceMarker &&
      !!String(r.child_name || '').trim() &&
      !!String(r.unit || '').trim() &&
      !!String(r.kelas || '').trim();
    if (isStudentMaster) addStudent(r, 'Data master');
    else if (r.child_name) {
      addStudent(r, hasAttendanceMarker ? 'Data absensi' : 'Data riwayat');
    }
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
  Logger.log(ringkas === true ? JSON.stringify(result) : JSON.stringify(result, null, 2));
  return result;
}

// Audit lanjutan untuk memeriksa SEMUA identitas santri yang memiliki lebih dari satu
// baris master di sheet Data. Bisa dijalankan per halaman: (offset, limit).
// Contoh: auditLanjutanBarisMasterSantriV56(0, 5), lalu gunakan nextOffset.
// Hanya membaca data; tidak membuat ID, menulis, mengubah, atau menghapus baris.
function auditLanjutanBarisMasterSantriV56(offset, limit) {
  var start = Math.max(0, Math.floor(Number(offset) || 0));
  var pageSize = Math.min(5, Math.max(1, Math.floor(Number(limit) || 3)));
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var dataRows = identityReadRowsV56(ss, 'Data');
  var groups = Object.create(null);

  function auditValue(value) {
    if (value instanceof Date) return value.toISOString();
    if (value === null || value === undefined) return '';
    return String(value).trim();
  }

  // Baris master santri punya type, attendance_type, dan attendance_status kosong.
  // Baris absensi bisa memiliki type kosong pada data lama, tetapi ditandai
  // attendance_type/attendance_status. Baris seperti itu TIDAK dihitung sebagai master.
  function isMasterStudentRow(row) {
    return !String(row.type || '').trim() &&
      !String(row.attendance_type || '').trim() &&
      !String(row.attendance_status || '').trim() &&
      !!String(row.child_name || '').trim() &&
      !!String(row.unit || '').trim() &&
      !!String(row.kelas || '').trim();
  }

  function uniqueValues(values) {
    var seen = Object.create(null);
    return values.map(function(value) { return String(value || '').trim(); })
      .filter(function(value) {
        if (!value || seen['VALUE:' + value]) return false;
        seen['VALUE:' + value] = true;
        return true;
      });
  }

  dataRows.forEach(function(row) {
    var name = String(row.child_name || '').trim();
    if (!name) return;
    var key = identityNormalizeStudentKeyV56(name, row.unit, row.kelas);
    if (!key) return;

    if (!groups[key]) {
      groups[key] = {
        key: key,
        names: [],
        allRows: 0,
        attendanceRows: 0,
        masterRows: []
      };
    }
    var group = groups[key];
    group.allRows++;
    if (group.names.indexOf(name) === -1) group.names.push(name);
    if (String(row.attendance_type || '').trim() ||
        String(row.attendance_status || '').trim()) {
      group.attendanceRows++;
    }
    if (isMasterStudentRow(row)) group.masterRows.push(row);
  });

  var candidates = Object.keys(groups).map(function(key) { return groups[key]; })
    .filter(function(group) {
      if (!group.masterRows.length) return false;
      var contexts = {};
      group.masterRows.forEach(function(row) {
        var context = String(row.unit || '').trim().toLowerCase() + '|' +
          String(row.kelas || '').trim().toLowerCase();
        contexts[context] = true;
      });
      return group.masterRows.length > 1 || Object.keys(contexts).length > 1;
    })
    .sort(function(a, b) { return a.names[0].localeCompare(b.names[0], 'id'); });

  var totalBarisMaster = candidates.reduce(function(total, group) {
    return total + group.masterRows.length;
  }, 0);
  var totalLintasKonteks = 0;
  var totalDuplikatDalamKonteks = 0;

  var page = candidates.slice(start, start + pageSize);
  var details = page.map(function(group) {
    var contextMap = Object.create(null);
    group.masterRows.forEach(function(row) {
      var context = String(row.unit || '').trim().toLowerCase() + '|' +
        String(row.kelas || '').trim().toLowerCase();
      if (!contextMap[context]) contextMap[context] = [];
      contextMap[context].push(row);
    });

    var contextKeys = Object.keys(contextMap).sort();
    var duplicateContexts = contextKeys.filter(function(context) {
      return contextMap[context].length > 1;
    });
    if (contextKeys.length > 1) totalLintasKonteks++;
    if (duplicateContexts.length) totalDuplikatDalamKonteks++;

    var meaningfulFields = ['child_name', 'unit', 'kelas', 'guru'];
    var differingFields = meaningfulFields.filter(function(field) {
      var seen = Object.create(null);
      group.masterRows.forEach(function(row) {
        seen['VALUE:' + auditValue(row[field])] = true;
      });
      return Object.keys(seen).length > 1;
    });

    var recordIds = uniqueValues(group.masterRows.map(function(row) { return row.record_id; }));
    var studentIds = uniqueValues(group.masterRows.map(function(row) { return row.student_id; }));
    var guruIds = uniqueValues(group.masterRows.map(function(row) { return row.guru_id; }));

    return {
      nama: group.names[0],
      variasiNama: group.names,
      kunciNormalisasi: group.key,
      konteksMaster: contextKeys,
      jumlahBarisMaster: group.masterRows.length,
      jumlahKonteksMaster: contextKeys.length,
      konteksDenganBarisBerulang: duplicateContexts,
      jumlahBarisSelainMaster: group.allRows - group.masterRows.length,
      jumlahBarisAbsensiTeridentifikasi: group.attendanceRows,
      jumlahRecordIdUnik: recordIds.length,
      jumlahStudentIdUnik: studentIds.length,
      studentIds: studentIds,
      guruIds: guruIds,
      kolomIdentitasBerbeda: differingFields,
      rincianBarisMaster: group.masterRows.map(function(row) {
        return {
          baris: row.__row,
          record_id: String(row.record_id || ''),
          nama: String(row.child_name || ''),
          unit: String(row.unit || ''),
          kelas: String(row.kelas || ''),
          guru: String(row.guru || ''),
          student_id: String(row.student_id || '')
        };
      })
    };
  });

  var nextOffset = start + details.length < candidates.length
    ? start + details.length
    : null;

  var result = {
    ok: true,
    mode: 'READ_ONLY_AUDIT',
    catatan: 'Baris absensi dengan attendance_type/attendance_status tidak dihitung sebagai master. Nama lintas unit/kelas tetap ditandai untuk verifikasi, bukan otomatis dianggap duplikat.',
    totalIdentitasKandidat: candidates.length,
    totalBarisMasterDalamKandidat: totalBarisMaster,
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

/**
 * Audit read-only untuk menelusuri riwayat yang mungkin terkait dengan baris master.
 * Pemanggil memberikan record_id baris master dari sheet Data.
 *
 * Penting:
 * - record_id adalah identitas satu baris, bukan otomatis foreign key riwayat.
 * - Kecocokan riwayat lama dinilai melalui nama normalisasi + unit/kelas.
 * - student_id dan referensi ID langsung dilaporkan terpisah.
 * - Fungsi ini tidak mengubah Spreadsheet.
 */
function auditKeterkaitanRiwayatSantriV56(targetRecordIds) {
  var requestedIds = Array.isArray(targetRecordIds)
    ? targetRecordIds.map(function(id) { return String(id || '').trim(); }).filter(Boolean)
    : [];
  var uniqueRequestedIds = requestedIds.filter(function(id, index) {
    return requestedIds.indexOf(id) === index;
  });
  if (!uniqueRequestedIds.length) {
    return {
      ok: false,
      mode: 'READ_ONLY_RELATIONSHIP_AUDIT',
      error: 'Kirim array record_id master yang akan ditelusuri.'
    };
  }
  if (uniqueRequestedIds.length > 20) {
    return {
      ok: false,
      mode: 'READ_ONLY_RELATIONSHIP_AUDIT',
      error: 'Maksimal 20 record_id per pemeriksaan.'
    };
  }

  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var rowsBySheet = {
    Data: identityReadRowsV56(ss, 'Data'),
    KeuanganSantri: identityReadRowsV56(ss, 'KeuanganSantri'),
    FotoSantri: identityReadRowsV56(ss, 'FotoSantri'),
    Pencapaian: identityReadRowsV56(ss, 'Pencapaian'),
    MasterSantri: identityReadRowsV56(ss, 'MasterSantri'),
    AuditKeuangan: identityReadRowsV56(ss, 'AuditKeuangan'),
    LogAktivitas: identityReadRowsV56(ss, 'LogAktivitas'),
    Akun: identityReadRowsV56(ss, 'Akun')
  };

  function clean(value) {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value.toISOString();
    return String(value).trim();
  }

  function nameKey(value) {
    return identityNormalizeStudentKeyV56(value, '', '');
  }

  function contextKey(row) {
    return clean(row.unit).toLowerCase() + '|' + clean(row.kelas).toLowerCase();
  }

  function isMasterDataRow(row) {
    return !clean(row.type) &&
      !clean(row.attendance_type) &&
      !clean(row.attendance_status) &&
      !!clean(row.child_name) &&
      !!clean(row.unit) &&
      !!clean(row.kelas);
  }

  function isAttendanceDataRow(row) {
    return !!clean(row.attendance_type) || !!clean(row.attendance_status);
  }

  function unique(values) {
    var seen = Object.create(null);
    return values.map(clean).filter(function(value) {
      if (!value || seen['V:' + value]) return false;
      seen['V:' + value] = true;
      return true;
    });
  }

  function countBy(rows, getter) {
    var counts = Object.create(null);
    rows.forEach(function(row) {
      var value = clean(getter(row)) || '(kosong)';
      counts[value] = (counts[value] || 0) + 1;
    });
    return Object.keys(counts).sort().map(function(key) {
      return { nilai: key, jumlah: counts[key] };
    });
  }

  function briefDataRow(row) {
    return {
      baris: row.__row,
      record_id: clean(row.record_id),
      type: clean(row.type),
      attendance_type: clean(row.attendance_type),
      attendance_status: clean(row.attendance_status),
      date: clean(row.date),
      status: clean(row.status)
    };
  }

  var dataRows = rowsBySheet.Data;
  var rowsById = Object.create(null);
  dataRows.forEach(function(row) {
    var id = clean(row.record_id);
    if (!id || uniqueRequestedIds.indexOf(id) === -1) return;
    if (!rowsById[id]) rowsById[id] = [];
    rowsById[id].push(row);
  });

  var missingRecordIds = uniqueRequestedIds.filter(function(id) {
    return !rowsById[id] || !rowsById[id].length;
  });
  var targetRows = [];
  uniqueRequestedIds.forEach(function(id) {
    (rowsById[id] || []).forEach(function(row) {
      targetRows.push({ requestedId: id, row: row });
    });
  });

  var nonMasterTargets = targetRows.filter(function(item) {
    return !isMasterDataRow(item.row);
  }).map(function(item) {
    return {
      record_id: item.requestedId,
      baris: item.row.__row,
      type: clean(item.row.type),
      attendance_type: clean(item.row.attendance_type),
      attendance_status: clean(item.row.attendance_status)
    };
  });

  var groups = Object.create(null);
  targetRows.filter(function(item) { return isMasterDataRow(item.row); })
    .forEach(function(item) {
      var row = item.row;
      var key = nameKey(row.child_name) + '\u001f' + contextKey(row);
      if (!groups[key]) {
        groups[key] = {
          key: key,
          nama: clean(row.child_name),
          normalizedName: nameKey(row.child_name),
          unit: clean(row.unit),
          kelas: clean(row.kelas),
          targetRows: []
        };
      }
      groups[key].targetRows.push(row);
    });

  // Semua sheet yang relevan diperiksa untuk nilai ID yang secara eksplisit
  // disimpan pada kolom selain record_id milik baris itu sendiri.
  var directReferenceSheets = Object.keys(rowsBySheet);
  var allRecordRows = [];
  directReferenceSheets.forEach(function(sheetName) {
    rowsBySheet[sheetName].forEach(function(row) {
      allRecordRows.push({ sheet: sheetName, row: row });
    });
  });

  function directRecordIdReferences(recordId) {
    var refs = [];
    allRecordRows.forEach(function(item) {
      Object.keys(item.row).forEach(function(field) {
        if (field === '__row' || field === 'record_id') return;
        if (clean(item.row[field]) === recordId) {
          refs.push({ sheet: item.sheet, baris: item.row.__row, kolom: field });
        }
      });
    });
    return refs;
  }

  function duplicateRecordIdRows(recordId) {
    return allRecordRows.filter(function(item) {
      return clean(item.row.record_id) === recordId;
    }).map(function(item) {
      return { sheet: item.sheet, baris: item.row.__row };
    });
  }

  function directStudentIdReferences(studentId) {
    if (!studentId) return [];
    var refs = [];
    allRecordRows.forEach(function(item) {
      Object.keys(item.row).forEach(function(field) {
        if (field !== 'student_id' && field !== 'student_ids') return;
        var value = clean(item.row[field]);
        var ids = field === 'student_ids' ? value.split(',').map(function(v) { return v.trim(); }) : [value];
        if (ids.indexOf(studentId) !== -1) {
          refs.push({ sheet: item.sheet, baris: item.row.__row, kolom: field });
        }
      });
    });
    return refs;
  }

  var results = Object.keys(groups).sort().map(function(groupKey) {
    var group = groups[groupKey];
    var key = group.normalizedName;
    var ctx = contextKey({ unit: group.unit, kelas: group.kelas });
    var matchingData = dataRows.filter(function(row) {
      return nameKey(row.child_name) === key;
    });
    var sameContextData = matchingData.filter(function(row) {
      return contextKey(row) === ctx;
    });
    var sameContextMasters = sameContextData.filter(isMasterDataRow);
    var sameContextAttendance = sameContextData.filter(isAttendanceDataRow);
    var sameContextTypedHistory = sameContextData.filter(function(row) {
      return !isMasterDataRow(row) && !isAttendanceDataRow(row) && !!clean(row.type);
    });
    var sameContextUnclassified = sameContextData.filter(function(row) {
      return !isMasterDataRow(row) && !isAttendanceDataRow(row) && !clean(row.type);
    });
    var otherContextCounts = countBy(matchingData.filter(function(row) {
      return contextKey(row) !== ctx;
    }), contextKey);

    var targetIds = unique(group.targetRows.map(function(row) { return row.record_id; }));
    var targetStudentIds = unique(group.targetRows.map(function(row) { return row.student_id; }));
    var historyStudentIds = unique(sameContextData.map(function(row) { return row.student_id; }));
    var studentIdRefs = [];
    targetStudentIds.forEach(function(id) {
      studentIdRefs = studentIdRefs.concat(directStudentIdReferences(id));
    });

    var financeByName = rowsBySheet.KeuanganSantri.filter(function(row) {
      return nameKey(row.child_name) === key;
    });
    var financeSameContext = financeByName.filter(function(row) {
      return contextKey(row) === ctx;
    });
    var financeUnknownContext = financeByName.filter(function(row) {
      return !clean(row.unit) || !clean(row.kelas);
    });
    var photosByName = rowsBySheet.FotoSantri.filter(function(row) {
      return nameKey(row.child_name) === key;
    });
    var achievementsByName = rowsBySheet.Pencapaian.filter(function(row) {
      return nameKey(row.child_name) === key;
    });
    var masterSantriByName = rowsBySheet.MasterSantri.filter(function(row) {
      return nameKey(row.nama) === key;
    });

    var idsForGroup = targetIds;
    var directRefs = [];
    var duplicateIds = [];
    idsForGroup.forEach(function(id) {
      directRefs = directRefs.concat(directRecordIdReferences(id).map(function(ref) {
        return Object.assign({ target_record_id: id }, ref);
      }));
      duplicateIds = duplicateIds.concat(duplicateRecordIdRows(id).map(function(ref) {
        return Object.assign({ target_record_id: id }, ref);
      }));
    });

    return {
      nama: group.nama,
      unit: group.unit,
      kelas: group.kelas,
      targetMaster: group.targetRows.map(function(row) {
        return {
          baris: row.__row,
          record_id: clean(row.record_id),
          student_id: clean(row.student_id)
        };
      }),
      validasiTarget: {
        jumlahRecordIdDimintaDalamKelompok: idsForGroup.length,
        jumlahBarisMasterDenganNamaDanKonteksSama: sameContextMasters.length,
        jumlahRecordIdBerbedaDalamMasterKonteks: unique(sameContextMasters.map(function(row) { return row.record_id; })).length
      },
      tautanLangsung: {
        catatan: 'record_id mengidentifikasi satu baris. Riwayat lama tidak dianggap terhubung langsung kecuali ditemukan nilai ID yang sama pada kolom referensi.',
        referensiRecordId: directRefs,
        kemunculanRecordIdSebagaiIdBaris: duplicateIds,
        studentIdsPadaBarisTarget: targetStudentIds,
        jumlahRiwayatDenganStudentIdTerisi: historyStudentIds.length,
        studentIdsPadaRiwayatKonteks: historyStudentIds,
        referensiStudentId: studentIdRefs
      },
      data: {
        jumlahBarisNamaSamaSemuaKonteks: matchingData.length,
        jumlahBarisDalamKonteksIni: sameContextData.length,
        jumlahMasterDalamKonteksIni: sameContextMasters.length,
        jumlahAbsensiDalamKonteksIni: sameContextAttendance.length,
        jumlahRiwayatBertipeDalamKonteksIni: sameContextTypedHistory.length,
        jenisRiwayat: countBy(sameContextTypedHistory, function(row) { return row.type; }),
        statusAbsensi: countBy(sameContextAttendance, function(row) { return row.attendance_status; }),
        tipeAbsensi: countBy(sameContextAttendance, function(row) { return row.attendance_type; }),
        barisTanpaKlasifikasiDalamKonteksIni: sameContextUnclassified.length,
        konteksLainDenganNamaSama: otherContextCounts,
        contohRiwayatDalamKonteksIni: sameContextData.filter(function(row) {
          return !isMasterDataRow(row);
        }).slice(0, 8).map(briefDataRow)
      },
      pembayaran: {
        jumlahBarisNamaSama: financeByName.length,
        jumlahBarisDenganUnitKelasSama: financeSameContext.length,
        jumlahBarisTanpaKonteksUnitKelas: financeUnknownContext.length,
        kategori: countBy(financeByName, function(row) { return row.kategori; }),
        studentIds: unique(financeByName.map(function(row) { return row.student_id; }))
      },
      fotoSantri: {
        jumlahBarisNamaSama: photosByName.length,
        catatan: 'Sheet FotoSantri tidak memiliki kolom unit/kelas; pencocokan ini hanya berdasarkan nama normalisasi.',
        studentIds: unique(photosByName.map(function(row) { return row.student_id; }))
      },
      pencapaian: {
        jumlahBarisNamaSama: achievementsByName.length,
        catatan: 'Sheet Pencapaian tidak memiliki kolom unit/kelas; pencocokan ini hanya berdasarkan nama normalisasi.',
        studentIds: unique(achievementsByName.map(function(row) { return row.student_id; }))
      },
      masterSantri: {
        jumlahBarisNamaSama: masterSantriByName.length,
        studentIds: unique(masterSantriByName.map(function(row) { return row.student_id; })),
        konteks: countBy(masterSantriByName, function(row) {
          return clean(row.unit).toLowerCase() + '|' + clean(row.kelas).toLowerCase();
        })
      }
    };
  });

  var result = {
    ok: true,
    mode: 'READ_ONLY_RELATIONSHIP_AUDIT',
    catatan: 'Tidak ada perubahan Spreadsheet. Riwayat pada Data/KeuanganSantri dicocokkan dengan nama normalisasi dan konteks unit/kelas. FotoSantri/Pencapaian hanya dapat dicocokkan berdasarkan nama jika student_id belum ada. record_id bukan otomatis foreign key.',
    jumlahRecordIdDiminta: uniqueRequestedIds.length,
    jumlahBarisTargetDitemukan: targetRows.length,
    recordIdTidakDitemukan: missingRecordIds,
    recordIdYangBukanBarisMaster: nonMasterTargets,
    jumlahKelompokNamaDanKonteks: results.length,
    data: results
  };

  Logger.log(JSON.stringify(result, null, 2));
  return result;
}


/**
 * Pemeriksaan read-only: meniru filter backend dan daftar absen frontend
 * untuk satu santri, unit, dan kelas pada akun Bendahara.
 *
 * Tidak memanggil getAllAppState() karena fungsi itu dapat mengisi record_id
 * kosong. Audit ini hanya membaca nilai Data apa adanya.
 */
function auditKesiapanAbsensiBendaharaV56(namaSantri, unitTarget, kelasTarget) {
  var targetName = String(namaSantri || '').trim();
  var targetUnit = String(unitTarget || '').trim();
  var targetKelas = String(kelasTarget || '').trim();
  if (!targetName || !targetUnit || !targetKelas) {
    return {
      ok: false,
      mode: 'READ_ONLY_ATTENDANCE_VISIBILITY_AUDIT',
      error: 'Nama santri, unit, dan kelas wajib diisi.'
    };
  }

  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var sheet = ss.getSheetByName('Data');
  if (!sheet || sheet.getLastRow() < 2) {
    return {
      ok: true,
      mode: 'READ_ONLY_ATTENDANCE_VISIBILITY_AUDIT',
      error: 'Sheet Data kosong atau tidak ditemukan.',
      bendaharaTidakDibatasiFilterKelasGuru: true
    };
  }

  var values = sheet.getDataRange().getValues();
  var headers = values[0].map(function(h) { return String(h || '').trim(); });
  function indexOf(name) { return headers.indexOf(name); }
  var iName = indexOf('child_name');
  var iUnit = indexOf('unit');
  var iClass = indexOf('kelas');
  var iType = indexOf('type');
  var iAttendanceType = indexOf('attendance_type');
  var iAttendanceStatus = indexOf('attendance_status');
  var iDate = indexOf('date');
  var iRecordId = indexOf('record_id');

  var required = [iName, iUnit, iClass, iType];
  if (required.some(function(i) { return i < 0; })) {
    return {
      ok: false,
      mode: 'READ_ONLY_ATTENDANCE_VISIBILITY_AUDIT',
      error: 'Kolom wajib child_name/unit/kelas/type tidak lengkap.',
      headerTerdeteksi: headers
    };
  }

  function valueAt(row, index) {
    return index < 0 || row[index] === null || row[index] === undefined
      ? ''
      : String(row[index]).trim();
  }
  function nameKey(value) {
    return securityNormalizeNameV55(value);
  }
  function isFrontendMasterCandidate(row) {
    return !valueAt(row, iType) &&
      !!valueAt(row, iName) &&
      valueAt(row, iUnit) === targetUnit &&
      valueAt(row, iClass) === targetKelas;
  }
  function isStrictMaster(row) {
    return !valueAt(row, iType) &&
      !(iAttendanceType >= 0 && valueAt(row, iAttendanceType)) &&
      !(iAttendanceStatus >= 0 && valueAt(row, iAttendanceStatus)) &&
      !!valueAt(row, iName) &&
      !!valueAt(row, iUnit) &&
      !!valueAt(row, iClass);
  }
  function backendWouldInclude(row, isStudentMaster) {
    var rowType = valueAt(row, iType);
    var isMaster = rowType.indexOf('Master') !== -1 ||
      rowType.indexOf('Aturan Poin') !== -1 ||
      isStudentMaster;
    var rawDate = iDate >= 0 ? row[iDate] : '';
    var limitDate = new Date();
    limitDate.setMonth(limitDate.getMonth() - 2);
    var rowDate = rawDate instanceof Date ? rawDate : new Date(rawDate);
    var tooOld = !isMaster && rawDate && rowDate < limitDate;
    return !tooOld;
  }

  var targetKey = nameKey(targetName);
  var sameNameRows = [];
  var sameContextRows = [];
  var sameContextFrontendCandidates = [];
  var sameContextStrictMasters = [];
  var legacyBlankTypeAttendanceRows = [];
  var backendIncludedTargetRows = [];
  var rowsWithExactTargetName = 0;

  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    if (nameKey(valueAt(row, iName)) !== targetKey) continue;
    rowsWithExactTargetName++;

    var unit = valueAt(row, iUnit);
    var kelas = valueAt(row, iClass);
    var rowType = valueAt(row, iType);
    var hasAttendanceMarker =
      (iAttendanceType >= 0 && !!valueAt(row, iAttendanceType)) ||
      (iAttendanceStatus >= 0 && !!valueAt(row, iAttendanceStatus));
    var strictMaster = isStrictMaster(row);
    var frontCandidate = isFrontendMasterCandidate(row);
    var sameContext = unit === targetUnit && kelas === targetKelas;
    var backendIncludes = backendWouldInclude(row, strictMaster);
    var summary = {
      baris: i + 1,
      record_id: valueAt(row, iRecordId),
      nama: valueAt(row, iName),
      unit: unit,
      kelas: kelas,
      type: rowType,
      attendance_type: iAttendanceType >= 0 ? valueAt(row, iAttendanceType) : '',
      attendance_status: iAttendanceStatus >= 0 ? valueAt(row, iAttendanceStatus) : '',
      date: iDate >= 0 && row[iDate] instanceof Date ? row[iDate].toISOString() :
        (iDate >= 0 ? valueAt(row, iDate) : ''),
      konteksSamaPersis: sameContext,
      lolosKriteriaMasterBackendYangSekarang: strictMaster || (
        !rowType && !!valueAt(row, iName) && !!unit && !!kelas
      ),
      lolosKandidatFrontendYangSekarang: frontCandidate,
      akanDikirimBackendDenganFilterDuaBulan: backendIncludes
    };
    sameNameRows.push(summary);
    if (!sameContext) continue;
    sameContextRows.push(summary);
    if (frontCandidate) sameContextFrontendCandidates.push(summary);
    if (strictMaster) sameContextStrictMasters.push(summary);
    if (!rowType && hasAttendanceMarker) legacyBlankTypeAttendanceRows.push(summary);
    if (backendIncludes) backendIncludedTargetRows.push(summary);
  }

  var frontendHasName = sameContextFrontendCandidates.some(function(row) {
    return nameKey(row.nama) === targetKey;
  });
  var result = {
    ok: true,
    mode: 'READ_ONLY_ATTENDANCE_VISIBILITY_AUDIT',
    roleSimulasi: 'bendahara',
    catatan: 'Tidak ada perubahan Spreadsheet. Jalur Bendahara tidak menjalankan filter kelas milik Guru. Backend dan frontend disimulasikan dari aturan kode saat ini.',
    target: {
      nama: targetName,
      unit: targetUnit,
      kelas: targetKelas
    },
    jumlahBarisNamaSamaSemuaKonteks: rowsWithExactTargetName,
    jumlahBarisNamaSamaDalamKonteks: sameContextRows.length,
    jumlahMasterKonservatifDalamKonteks: sameContextStrictMasters.length,
    jumlahKandidatDaftarAbsenFrontendDalamKonteks: sameContextFrontendCandidates.length,
    namaAkanMunculDiDaftarAbsenDenganFilterFrontendSaatIni: frontendHasName,
    jumlahBarisNamaSamaYangAkanDikirimBackend: backendIncludedTargetRows.length,
    jumlahBarisAbsensiLegacyTypeKosongDalamKonteks: legacyBlankTypeAttendanceRows.length,
    sumberPilihanKelas: {
      TPQ: ['A', 'B', 'C'],
      TKQ: ['A', 'B'],
      PAUDQU: ['A', 'B'],
      Bimbel: ['Calistung', 'B. Inggris', 'Matematika']
    },
    rincianDalamKonteks: sameContextRows,
    namaSamaKonteksLain: sameNameRows.filter(function(row) {
      return !row.konteksSamaPersis;
    }).slice(0, 15)
  };

  Logger.log(JSON.stringify(result, null, 2));
  return result;
}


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

/**
 * Resolusi manual khusus Adiba Sabrina Ghania.
 *
 * Pengguna telah mengonfirmasi bahwa Adiba di Bimbel Calistung dan TPQ A
 * adalah anak yang sama. Pemeriksaan ini sengaja membatasi konteks yang
 * disetujui dan tidak menyentuh baris bernama sama di konteks lain.
 *
 * Audit = read-only. Penerapan membutuhkan token khusus dan dilakukan
 * terpisah oleh pemilik Spreadsheet setelah meninjau hasil audit.
 */
function auditPemetaanManualAdibaV56() {
  var targetName = 'Adiba Sabrina Ghania';
  var targetKey = securityNormalizeNameV55(targetName);
  var approvedContexts = [
    { unit: 'Bimbel', kelas: 'Calistung' },
    { unit: 'TPQ', kelas: 'A' }
  ];

  function clean(value) {
    return value === null || value === undefined ? '' : String(value).trim();
  }
  function nameKey(value) {
    return securityNormalizeNameV55(value);
  }
  function contextKey(row) {
    return clean(row.unit).toLowerCase() + '|' + clean(row.kelas).toLowerCase();
  }
  function unique(values) {
    var seen = Object.create(null);
    return values.map(clean).filter(function(value) {
      if (!value || seen['ID:' + value]) return false;
      seen['ID:' + value] = true;
      return true;
    });
  }
  function strictMaster(row) {
    return !clean(row.type) &&
      !clean(row.attendance_type) &&
      !clean(row.attendance_status) &&
      !!clean(row.child_name) &&
      !!clean(row.unit) &&
      !!clean(row.kelas);
  }
  function countsByContext(rows) {
    var counts = Object.create(null);
    rows.forEach(function(row) {
      var key = contextKey(row) || '(konteks kosong)';
      counts[key] = (counts[key] || 0) + 1;
    });
    return Object.keys(counts).sort().map(function(key) {
      return { konteks: key, jumlah: counts[key] };
    });
  }

  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var dataRows = identityReadRowsV56(ss, 'Data');
  var financeRows = identityReadRowsV56(ss, 'KeuanganSantri');
  var masterRows = identityReadRowsV56(ss, 'MasterSantri');
  var photoRows = identityReadRowsV56(ss, 'FotoSantri');
  var achievementRows = identityReadRowsV56(ss, 'Pencapaian');

  var allowed = Object.create(null);
  approvedContexts.forEach(function(context) {
    allowed[context.unit.toLowerCase() + '|' + context.kelas.toLowerCase()] = true;
  });

  var sameNameData = dataRows.filter(function(row) { return nameKey(row.child_name) === targetKey; });
  var scopedData = sameNameData.filter(function(row) { return !!allowed[contextKey(row)]; });
  var outsideData = sameNameData.filter(function(row) { return !allowed[contextKey(row)]; });
  var scopedMasters = scopedData.filter(strictMaster);
  var scopedFinance = financeRows.filter(function(row) {
    return nameKey(row.child_name) === targetKey && !!allowed[contextKey(row)];
  });
  var outsideFinance = financeRows.filter(function(row) {
    return nameKey(row.child_name) === targetKey && !allowed[contextKey(row)];
  });
  var sameNameMasterRows = masterRows.filter(function(row) { return nameKey(row.nama) === targetKey; });
  var sameNamePhotos = photoRows.filter(function(row) { return nameKey(row.child_name) === targetKey; });
  var sameNameAchievements = achievementRows.filter(function(row) { return nameKey(row.child_name) === targetKey; });

  var existingMasterContextsOutsideApproval = [];
  sameNameMasterRows.forEach(function(row) {
    var baseContext = contextKey(row);
    if (baseContext !== '|' && !allowed[baseContext] && existingMasterContextsOutsideApproval.indexOf(baseContext) === -1) {
      existingMasterContextsOutsideApproval.push(baseContext);
    }
    try {
      var savedContexts = JSON.parse(String(row.contexts_json || '[]'));
      if (Array.isArray(savedContexts)) savedContexts.forEach(function(value) {
        var context = clean(value).toLowerCase();
        if (context && !allowed[context] && existingMasterContextsOutsideApproval.indexOf(context) === -1) {
          existingMasterContextsOutsideApproval.push(context);
        }
      });
    } catch (err) {
      if (clean(row.contexts_json)) existingMasterContextsOutsideApproval.push('(contexts_json tidak valid)');
    }
  });

  var masterCountByContext = approvedContexts.map(function(context) {
    var key = context.unit.toLowerCase() + '|' + context.kelas.toLowerCase();
    return {
      konteks: key,
      jumlahMaster: scopedMasters.filter(function(row) { return contextKey(row) === key; }).length
    };
  });

  var existingIds = unique(
    scopedData.map(function(row) { return row.student_id; })
      .concat(scopedFinance.map(function(row) { return row.student_id; }))
      .concat(sameNameMasterRows.map(function(row) { return row.student_id; }))
      .concat(sameNamePhotos.map(function(row) { return row.student_id; }))
      .concat(sameNameAchievements.map(function(row) { return row.student_id; }))
  );

  var conflicts = [];
  if (outsideData.length) {
    conflicts.push({
      kode: 'DATA_DI_LUAR_KONTEKS_DISETUJUI',
      pesan: 'Masih ada baris Data bernama sama di luar dua konteks yang disetujui. Pemetaan dihentikan agar tidak melebar otomatis.',
      jumlah: outsideData.length,
      konteks: countsByContext(outsideData)
    });
  }
  masterCountByContext.forEach(function(item) {
    if (!item.jumlahMaster) conflicts.push({
      kode: 'MASTER_KONTEKS_TIDAK_DITEMUKAN',
      pesan: 'Tidak ditemukan baris master pada konteks yang disetujui.',
      konteks: item.konteks
    });
  });
  if (sameNameMasterRows.length > 1) {
    conflicts.push({
      kode: 'MASTER_SANTRI_BERULANG',
      pesan: 'Sudah ada lebih dari satu baris MasterSantri dengan nama yang sama.',
      jumlah: sameNameMasterRows.length
    });
  }
  if (existingMasterContextsOutsideApproval.length) {
    conflicts.push({
      kode: 'KONTEKS_MASTER_SANTRI_BELUM_DISEPAKATI',
      pesan: 'MasterSantri sudah memiliki konteks lain yang belum dikonfirmasi untuk identitas ini.',
      konteks: existingMasterContextsOutsideApproval
    });
  }
  if (existingIds.length > 1) {
    conflicts.push({
      kode: 'STUDENT_ID_BERBEDA',
      pesan: 'Ditemukan lebih dari satu student_id pada data yang akan dipetakan.',
      studentIds: existingIds
    });
  }

  var dataSheet = ss.getSheetByName('Data');
  var financeSheet = ss.getSheetByName('KeuanganSantri');
  var masterSheet = ss.getSheetByName('MasterSantri');
  [
    { sheet: dataSheet, name: 'Data' },
    { sheet: financeSheet, name: 'KeuanganSantri' },
    { sheet: masterSheet, name: 'MasterSantri' }
  ].forEach(function(item) {
    if (!item.sheet) {
      conflicts.push({ kode: 'SHEET_TIDAK_DITEMUKAN', sheet: item.name });
      return;
    }
    var headers = item.sheet.getRange(1, 1, 1, item.sheet.getLastColumn()).getValues()[0].map(clean);
    var requiredHeaders = item.name === 'MasterSantri'
      ? ['student_id', 'nama', 'unit', 'kelas', 'contexts_json']
      : ['student_id', 'child_name', 'unit', 'kelas'];
    requiredHeaders.forEach(function(header) {
      if (headers.indexOf(header) < 0) conflicts.push({
        kode: 'KOLOM_WAJIB_TIDAK_DITEMUKAN',
        sheet: item.name,
        kolom: header
      });
    });
  });

  var candidateId = existingIds.length === 1 ? existingIds[0] : '';
  if (candidateId) {
    var collisionSheets = [
      { name: 'Data', rows: dataRows, nameField: 'child_name' },
      { name: 'KeuanganSantri', rows: financeRows, nameField: 'child_name' },
      { name: 'FotoSantri', rows: photoRows, nameField: 'child_name' },
      { name: 'Pencapaian', rows: achievementRows, nameField: 'child_name' },
      { name: 'MasterSantri', rows: masterRows, nameField: 'nama' }
    ];
    var collisions = [];
    collisionSheets.forEach(function(item) {
      item.rows.forEach(function(row) {
        if (clean(row.student_id) === candidateId && nameKey(row[item.nameField]) !== targetKey) {
          collisions.push({ sheet: item.name, baris: row.__row, nama: clean(row[item.nameField]) });
        }
      });
    });
    if (collisions.length) conflicts.push({
      kode: 'STUDENT_ID_DIPAKAI_NAMA_LAIN',
      pesan: 'Student ID kandidat sudah dipakai oleh nama lain.',
      rincian: collisions.slice(0, 20)
    });
  }

  return {
    ok: true,
    mode: 'READ_ONLY_MANUAL_IDENTITY_PREVIEW',
    nama: targetName,
    keputusanPengguna: 'Anak yang sama pada Bimbel Calistung dan TPQ A',
    konteksDisetujui: approvedContexts,
    tidakMengubahSpreadsheet: true,
    bisaDiterapkanDenganPersetujuanTerpisah: conflicts.length === 0,
    studentIdYangSudahAda: candidateId,
    jumlahBarisDataDalamKonteksDisetujui: scopedData.length,
    jumlahBarisMasterDalamKonteksDisetujui: scopedMasters.length,
    rincianMaster: scopedMasters.map(function(row) {
      return {
        baris: row.__row,
        record_id: clean(row.record_id),
        unit: clean(row.unit),
        kelas: clean(row.kelas),
        student_id: clean(row.student_id)
      };
    }),
    masterPerKonteks: masterCountByContext,
    barisDataPerKonteksDisetujui: countsByContext(scopedData),
    jumlahTransaksiKeuanganDalamKonteksDisetujui: scopedFinance.length,
    transaksiKeuanganPerKonteksDisetujui: countsByContext(scopedFinance),
    jumlahTransaksiKeuanganDiLuarKonteksDisetujuiTidakDiubah: outsideFinance.length,
    keuanganDiLuarKonteksPerKonteks: countsByContext(outsideFinance),
    jumlahBarisDataDiLuarKonteksDisetujui: outsideData.length,
    jumlahFotoBernamaSamaTidakDiubah: sameNamePhotos.length,
    jumlahPencapaianBernamaSamaTidakDiubah: sameNameAchievements.length,
    jumlahBarisMasterSantriBernamaSama: sameNameMasterRows.length,
    studentIdsDitemukan: existingIds,
    konflik: conflicts
  };
}

/**
 * Penerapan pemetaan Adiba hanya untuk Bimbel Calistung + TPQ A.
 *
 * Tidak menghapus atau menggabungkan baris Data. Hanya mengisi student_id
 * pada baris Data/KeuanganSantri dengan nama dan konteks yang disetujui.
 * FotoSantri, Pencapaian, Akun, dan transaksi di konteks lain tidak disentuh.
 *
 * Fungsi ini TIDAK dipanggil otomatis. Pemilik Spreadsheet harus menjalankannya
 * secara sadar dengan token persetujuan khusus setelah meninjau audit.
 */
function terapkanPemetaanManualAdibaV56(konfirmasi) {
  var requiredConfirmation = 'SETUJUI_PEMETAAN_ADIBA_SABRINA_GHANIA_V56';
  if (String(konfirmasi || '') !== requiredConfirmation) {
    return {
      ok: false,
      mode: 'MANUAL_IDENTITY_MAPPING_BLOCKED',
      error: 'KONFIRMASI_DIBUTUHKAN',
      pesan: 'Pemetaan belum dijalankan. Token persetujuan khusus wajib diberikan.'
    };
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return {
      ok: false,
      mode: 'MANUAL_IDENTITY_MAPPING_BLOCKED',
      error: 'LOCK_TIMEOUT',
      pesan: 'Ada proses Spreadsheet lain yang sedang berjalan. Tidak ada perubahan dilakukan.'
    };
  }

  try {
    var preview = auditPemetaanManualAdibaV56();
    if (!preview.ok || !preview.bisaDiterapkanDenganPersetujuanTerpisah) {
      return {
        ok: false,
        mode: 'MANUAL_IDENTITY_MAPPING_BLOCKED',
        pesan: 'Audit ulang menemukan konflik. Tidak ada pemetaan yang diterapkan.',
        audit: preview
      };
    }

    var targetName = 'Adiba Sabrina Ghania';
    var targetKey = securityNormalizeNameV55(targetName);
    var approvedContexts = [
      { unit: 'Bimbel', kelas: 'Calistung' },
      { unit: 'TPQ', kelas: 'A' }
    ];
    var allowed = Object.create(null);
    approvedContexts.forEach(function(context) {
      allowed[context.unit.toLowerCase() + '|' + context.kelas.toLowerCase()] = true;
    });
    function clean(value) {
      return value === null || value === undefined ? '' : String(value).trim();
    }
    function nameKey(value) {
      return securityNormalizeNameV55(value);
    }
    function contextKey(row) {
      return clean(row.unit).toLowerCase() + '|' + clean(row.kelas).toLowerCase();
    }

    var ss = SpreadsheetApp.openByUrl(SHEET_URL);
    var masterSheet = ss.getSheetByName('MasterSantri');
    var masterValues = masterSheet.getDataRange().getValues();
    var masterHeaders = masterValues[0].map(clean);
    var masterIdIndex = masterHeaders.indexOf('student_id');
    var masterNameIndex = masterHeaders.indexOf('nama');
    var masterUnitIndex = masterHeaders.indexOf('unit');
    var masterClassIndex = masterHeaders.indexOf('kelas');
    var contextsIndex = masterHeaders.indexOf('contexts_json');
    var statusIndex = masterHeaders.indexOf('status');
    var createdIndex = masterHeaders.indexOf('created_at');
    var updatedIndex = masterHeaders.indexOf('updated_at');

    var studentId = preview.studentIdYangSudahAda ||
      ('STU_' + Utilities.getUuid().replace(/-/g, ''));
    var now = new Date();
    var existingMasterRows = identityReadRowsV56(ss, 'MasterSantri').filter(function(row) {
      return nameKey(row.nama) === targetKey;
    });
    if (existingMasterRows.length > 1) {
      return {
        ok: false,
        mode: 'MANUAL_IDENTITY_MAPPING_BLOCKED',
        error: 'MASTER_SANTRI_BERULANG',
        pesan: 'MasterSantri berubah sejak audit. Tidak ada pemetaan diterapkan.'
      };
    }

    if (existingMasterRows.length === 1) {
      var masterRow = existingMasterRows[0];
      var rowNumber = masterRow.__row;
      var currentMasterId = clean(masterRow.student_id);
      if (currentMasterId && currentMasterId !== studentId) {
        return {
          ok: false,
          mode: 'MANUAL_IDENTITY_MAPPING_BLOCKED',
          error: 'STUDENT_ID_BERUBAH',
          pesan: 'student_id MasterSantri berubah sejak audit. Tidak ada pemetaan diterapkan.'
        };
      }
      var savedContexts = [];
      try {
        var parsedContexts = JSON.parse(String(masterRow.contexts_json || '[]'));
        if (Array.isArray(parsedContexts)) savedContexts = parsedContexts.map(clean).filter(Boolean);
      } catch (err) {}
      approvedContexts.forEach(function(context) {
        var key = context.unit.toLowerCase() + '|' + context.kelas.toLowerCase();
        if (savedContexts.indexOf(key) === -1) savedContexts.push(key);
      });
      if (!currentMasterId) masterSheet.getRange(rowNumber, masterIdIndex + 1).setValue(studentId);
      if (masterUnitIndex >= 0 && !clean(masterRow.unit)) masterSheet.getRange(rowNumber, masterUnitIndex + 1).setValue('Bimbel');
      if (masterClassIndex >= 0 && !clean(masterRow.kelas)) masterSheet.getRange(rowNumber, masterClassIndex + 1).setValue('Calistung');
      if (contextsIndex >= 0) masterSheet.getRange(rowNumber, contextsIndex + 1).setValue(JSON.stringify(savedContexts));
      if (updatedIndex >= 0) masterSheet.getRange(rowNumber, updatedIndex + 1).setValue(now);
    } else {
      var representative = preview.rincianMaster[0];
      var newMaster = masterHeaders.map(function(header) {
        if (header === 'student_id') return studentId;
        if (header === 'nama') return targetName;
        if (header === 'unit') return representative.unit;
        if (header === 'kelas') return representative.kelas;
        if (header === 'status') return 'aktif';
        if (header === 'contexts_json') return JSON.stringify(approvedContexts.map(function(context) {
          return context.unit.toLowerCase() + '|' + context.kelas.toLowerCase();
        }));
        if (header === 'created_at' || header === 'updated_at') return now;
        return '';
      });
      masterSheet.appendRow(newMaster);
    }

    function fillApprovedContextIds(sheetName) {
      var sheet = ss.getSheetByName(sheetName);
      if (!sheet || sheet.getLastRow() < 2) return 0;
      var values = sheet.getDataRange().getValues();
      var headers = values[0].map(clean);
      var idIndex = headers.indexOf('student_id');
      var nameIndex = headers.indexOf('child_name');
      var unitIndex = headers.indexOf('unit');
      var classIndex = headers.indexOf('kelas');
      if ([idIndex, nameIndex, unitIndex, classIndex].some(function(index) { return index < 0; })) {
        throw new Error('Kolom identitas tidak lengkap pada sheet ' + sheetName);
      }
      var output = [];
      var updatedCount = 0;
      for (var i = 1; i < values.length; i++) {
        var currentId = clean(values[i][idIndex]);
        var sameTarget = nameKey(values[i][nameIndex]) === targetKey;
        var inApprovedContext = !!allowed[
          clean(values[i][unitIndex]).toLowerCase() + '|' + clean(values[i][classIndex]).toLowerCase()
        ];
        if (sameTarget && inApprovedContext) {
          if (currentId && currentId !== studentId) {
            throw new Error('Konflik student_id ditemukan pada ' + sheetName + ' baris ' + (i + 1));
          }
          if (!currentId) updatedCount++;
          currentId = studentId;
        }
        output.push([currentId]);
      }
      if (updatedCount) sheet.getRange(2, idIndex + 1, output.length, 1).setValues(output);
      return updatedCount;
    }

    var updatedData = fillApprovedContextIds('Data');
    var updatedFinance = fillApprovedContextIds('KeuanganSantri');
    SpreadsheetApp.flush();

    return {
      ok: true,
      mode: 'APPLIED_MANUAL_IDENTITY_MAPPING',
      nama: targetName,
      student_id: studentId,
      konteksDisetujui: approvedContexts,
      masterSantri: existingMasterRows.length ? 'DIPERBARUI' : 'DIBUAT',
      barisDataDiberiStudentId: updatedData,
      barisKeuanganDalamKonteksDisetujuiDiberiStudentId: updatedFinance,
      barisMasterDataTidakDihapus: true,
      keuanganDiLuarKonteksTidakDiubah: true,
      fotoPencapaianDanAkunTidakDiubah: true,
      pesan: 'Pemetaan diterapkan hanya pada dua konteks yang telah dikonfirmasi. Baris transaksi dan riwayat tetap dipertahankan.'
    };
  } catch (error) {
    return {
      ok: false,
      mode: 'MANUAL_IDENTITY_MAPPING_ERROR',
      pesan: 'Pemetaan terhenti. Periksa MasterSantri dan kolom student_id untuk melanjutkan dengan aman.',
      error: String(error && error.message ? error.message : error)
    };
  } finally {
    lock.releaseLock();
  }
}





/**
 * Resolusi manual khusus Septian Sugiharto.
 * Pengguna telah mengonfirmasi bahwa Septian di TPQ A dan TKQ B
 * adalah anak yang sama. Transaksi keuangan tanpa konteks tidak ditautkan.
 */
function auditPemetaanManualSeptianV56() {
  var targetName = 'Septian Sugiharto';
  var targetKey = securityNormalizeNameV55(targetName);
  var approvedContexts = [
    { unit: 'TPQ', kelas: 'A' },
    { unit: 'TKQ', kelas: 'B' }
  ];

  function clean(value) {
    return value === null || value === undefined ? '' : String(value).trim();
  }
  function nameKey(value) {
    return securityNormalizeNameV55(value);
  }
  function contextKey(row) {
    return clean(row.unit).toLowerCase() + '|' + clean(row.kelas).toLowerCase();
  }
  function unique(values) {
    var seen = Object.create(null);
    return values.map(clean).filter(function(value) {
      if (!value || seen['ID:' + value]) return false;
      seen['ID:' + value] = true;
      return true;
    });
  }
  function strictMaster(row) {
    return !clean(row.type) &&
      !clean(row.attendance_type) &&
      !clean(row.attendance_status) &&
      !!clean(row.child_name) &&
      !!clean(row.unit) &&
      !!clean(row.kelas);
  }
  function countsByContext(rows) {
    var counts = Object.create(null);
    rows.forEach(function(row) {
      var key = contextKey(row) || '(konteks kosong)';
      counts[key] = (counts[key] || 0) + 1;
    });
    return Object.keys(counts).sort().map(function(key) {
      return { konteks: key, jumlah: counts[key] };
    });
  }

  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var dataRows = identityReadRowsV56(ss, 'Data');
  var financeRows = identityReadRowsV56(ss, 'KeuanganSantri');
  var masterRows = identityReadRowsV56(ss, 'MasterSantri');
  var photoRows = identityReadRowsV56(ss, 'FotoSantri');
  var achievementRows = identityReadRowsV56(ss, 'Pencapaian');
  var allowed = Object.create(null);
  approvedContexts.forEach(function(context) {
    allowed[context.unit.toLowerCase() + '|' + context.kelas.toLowerCase()] = true;
  });

  var sameNameData = dataRows.filter(function(row) { return nameKey(row.child_name) === targetKey; });
  var scopedData = sameNameData.filter(function(row) { return !!allowed[contextKey(row)]; });
  var outsideData = sameNameData.filter(function(row) { return !allowed[contextKey(row)]; });
  var scopedMasters = scopedData.filter(strictMaster);
  var sameNameFinance = financeRows.filter(function(row) { return nameKey(row.child_name) === targetKey; });
  var sameNameMasterRows = masterRows.filter(function(row) { return nameKey(row.nama) === targetKey; });
  var sameNamePhotos = photoRows.filter(function(row) { return nameKey(row.child_name) === targetKey; });
  var sameNameAchievements = achievementRows.filter(function(row) { return nameKey(row.child_name) === targetKey; });

  var approvedMasterContexts = [];
  sameNameMasterRows.forEach(function(row) {
    var baseContext = contextKey(row);
    if (baseContext !== '|' && !allowed[baseContext] && approvedMasterContexts.indexOf(baseContext) === -1) {
      approvedMasterContexts.push(baseContext);
    }
    try {
      var savedContexts = JSON.parse(String(row.contexts_json || '[]'));
      if (Array.isArray(savedContexts)) savedContexts.forEach(function(value) {
        var context = clean(value).toLowerCase();
        if (context && !allowed[context] && approvedMasterContexts.indexOf(context) === -1) {
          approvedMasterContexts.push(context);
        }
      });
    } catch (err) {
      if (clean(row.contexts_json)) approvedMasterContexts.push('(contexts_json tidak valid)');
    }
  });

  var masterPerContext = approvedContexts.map(function(context) {
    var key = context.unit.toLowerCase() + '|' + context.kelas.toLowerCase();
    return {
      konteks: key,
      jumlahMaster: scopedMasters.filter(function(row) { return contextKey(row) === key; }).length
    };
  });
  var ids = unique(scopedData.map(function(row) { return row.student_id; })
    .concat(sameNameMasterRows.map(function(row) { return row.student_id; }))
    .concat(sameNamePhotos.map(function(row) { return row.student_id; }))
    .concat(sameNameAchievements.map(function(row) { return row.student_id; })));
  var financeIdsTidakDitautkan = unique(sameNameFinance.map(function(row) { return row.student_id; }));
  var conflicts = [];

  if (outsideData.length) conflicts.push({
    kode: 'DATA_DI_LUAR_KONTEKS_DISETUJUI',
    pesan: 'Ada baris Data bernama sama di luar TPQ A dan TKQ B. Pemetaan dihentikan.',
    jumlah: outsideData.length,
    konteks: countsByContext(outsideData)
  });
  if (!masterPerContext.some(function(item) { return item.konteks === 'tpq|a' && item.jumlahMaster > 0; })) {
    conflicts.push({
      kode: 'MASTER_TPQ_A_TIDAK_DITEMUKAN',
      pesan: 'Baris master TPQ A yang menjadi konteks utama tidak ditemukan.'
    });
  }
  if (sameNameMasterRows.length > 1) conflicts.push({
    kode: 'MASTER_SANTRI_BERULANG',
    pesan: 'Sudah ada lebih dari satu baris MasterSantri untuk nama ini.',
    jumlah: sameNameMasterRows.length
  });
  if (approvedMasterContexts.length) conflicts.push({
    kode: 'KONTEKS_MASTER_SANTRI_BELUM_DISEPAKATI',
    pesan: 'MasterSantri sudah memiliki konteks lain yang belum dikonfirmasi.',
    konteks: approvedMasterContexts
  });
  if (ids.length > 1) conflicts.push({
    kode: 'STUDENT_ID_BERBEDA',
    pesan: 'Ditemukan lebih dari satu student_id pada Data/master/foto/pencapaian bernama sama.',
    studentIds: ids
  });
  if (financeIdsTidakDitautkan.length && (ids.length !== 1 || financeIdsTidakDitautkan.some(function(id) { return id !== ids[0]; }))) {
    conflicts.push({
      kode: 'STUDENT_ID_KEUANGAN_TANPA_KONTEKS',
      pesan: 'Transaksi keuangan tanpa unit/kelas sudah memiliki student_id yang tidak dapat dipastikan keterkaitannya. Tidak ditautkan otomatis.',
      studentIdsKeuangan: financeIdsTidakDitautkan
    });
  }

  var dataSheet = ss.getSheetByName('Data');
  var masterSheet = ss.getSheetByName('MasterSantri');
  [
    { sheet: dataSheet, name: 'Data' },
    { sheet: masterSheet, name: 'MasterSantri' }
  ].forEach(function(item) {
    if (!item.sheet) {
      conflicts.push({ kode: 'SHEET_TIDAK_DITEMUKAN', sheet: item.name });
      return;
    }
    var headers = item.sheet.getRange(1, 1, 1, item.sheet.getLastColumn()).getValues()[0].map(clean);
    var requiredHeaders = item.name === 'MasterSantri'
      ? ['student_id', 'nama', 'unit', 'kelas', 'contexts_json']
      : ['student_id', 'child_name', 'unit', 'kelas'];
    requiredHeaders.forEach(function(header) {
      if (headers.indexOf(header) < 0) conflicts.push({
        kode: 'KOLOM_WAJIB_TIDAK_DITEMUKAN',
        sheet: item.name,
        kolom: header
      });
    });
  });

  var candidateId = ids.length === 1 ? ids[0] : '';
  if (candidateId) {
    var collisionSheets = [
      { name: 'Data', rows: dataRows, nameField: 'child_name' },
      { name: 'KeuanganSantri', rows: financeRows, nameField: 'child_name' },
      { name: 'FotoSantri', rows: photoRows, nameField: 'child_name' },
      { name: 'Pencapaian', rows: achievementRows, nameField: 'child_name' },
      { name: 'MasterSantri', rows: masterRows, nameField: 'nama' }
    ];
    var collisions = [];
    collisionSheets.forEach(function(item) {
      item.rows.forEach(function(row) {
        if (clean(row.student_id) === candidateId && nameKey(row[item.nameField]) !== targetKey) {
          collisions.push({ sheet: item.name, baris: row.__row, nama: clean(row[item.nameField]) });
        }
      });
    });
    if (collisions.length) conflicts.push({
      kode: 'STUDENT_ID_DIPAKAI_NAMA_LAIN',
      pesan: 'Student ID kandidat sudah dipakai oleh nama lain.',
      rincian: collisions.slice(0, 20)
    });
  }

  return {
    ok: true,
    mode: 'READ_ONLY_MANUAL_IDENTITY_PREVIEW',
    nama: targetName,
    keputusanPengguna: 'Anak yang sama pada TPQ A dan TKQ B',
    konteksDisetujui: approvedContexts,
    tidakMengubahSpreadsheet: true,
    bisaDiterapkanDenganPersetujuanTerpisah: conflicts.length === 0,
    studentIdYangSudahAda: candidateId,
    jumlahBarisDataDalamKonteksDisetujui: scopedData.length,
    jumlahBarisMasterDalamKonteksDisetujui: scopedMasters.length,
    rincianMaster: scopedMasters.map(function(row) {
      return {
        baris: row.__row,
        record_id: clean(row.record_id),
        unit: clean(row.unit),
        kelas: clean(row.kelas),
        student_id: clean(row.student_id)
      };
    }),
    masterPerKonteks: masterPerContext,
    barisDataPerKonteksDisetujui: countsByContext(scopedData),
    jumlahBarisDataDiLuarKonteksDisetujui: outsideData.length,
    jumlahTransaksiKeuanganBernamaSamaTidakDitautkan: sameNameFinance.length,
    keuanganPerKonteks: countsByContext(sameNameFinance),
    studentIdsKeuanganTidakDitautkan: financeIdsTidakDitautkan,
    jumlahFotoBernamaSamaTidakDiubah: sameNamePhotos.length,
    jumlahPencapaianBernamaSamaTidakDiubah: sameNameAchievements.length,
    jumlahBarisMasterSantriBernamaSama: sameNameMasterRows.length,
    studentIdsDitemukan: ids,
    konflik: conflicts
  };
}

/**
 * Pemetaan Septian hanya untuk TPQ A dan TKQ B.
 * Transaksi KeuanganSantri yang tidak memiliki unit/kelas sengaja tidak disentuh.
 */
function terapkanPemetaanManualSeptianV56(konfirmasi) {
  var requiredConfirmation = 'SETUJUI_PEMETAAN_SEPTIAN_SUGIHARTO_V56';
  if (String(konfirmasi || '') !== requiredConfirmation) {
    return {
      ok: false,
      mode: 'MANUAL_IDENTITY_MAPPING_BLOCKED',
      error: 'KONFIRMASI_DIBUTUHKAN',
      pesan: 'Pemetaan belum dijalankan. Token persetujuan khusus wajib diberikan.'
    };
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return {
      ok: false,
      mode: 'MANUAL_IDENTITY_MAPPING_BLOCKED',
      error: 'LOCK_TIMEOUT',
      pesan: 'Ada proses Spreadsheet lain yang sedang berjalan. Tidak ada perubahan dilakukan.'
    };
  }

  try {
    var preview = auditPemetaanManualSeptianV56();
    if (!preview.ok || !preview.bisaDiterapkanDenganPersetujuanTerpisah) {
      return {
        ok: false,
        mode: 'MANUAL_IDENTITY_MAPPING_BLOCKED',
        pesan: 'Audit ulang menemukan konflik. Tidak ada pemetaan yang diterapkan.',
        audit: preview
      };
    }

    var targetName = 'Septian Sugiharto';
    var targetKey = securityNormalizeNameV55(targetName);
    var approvedContexts = [
      { unit: 'TPQ', kelas: 'A' },
      { unit: 'TKQ', kelas: 'B' }
    ];
    var allowed = Object.create(null);
    approvedContexts.forEach(function(context) {
      allowed[context.unit.toLowerCase() + '|' + context.kelas.toLowerCase()] = true;
    });
    function clean(value) {
      return value === null || value === undefined ? '' : String(value).trim();
    }
    function nameKey(value) {
      return securityNormalizeNameV55(value);
    }
    function contextKey(row) {
      return clean(row.unit).toLowerCase() + '|' + clean(row.kelas).toLowerCase();
    }

    var ss = SpreadsheetApp.openByUrl(SHEET_URL);
    var dataSheet = ss.getSheetByName('Data');
    var masterSheet = ss.getSheetByName('MasterSantri');
    var dataValues = dataSheet.getDataRange().getValues();
    var dataHeaders = dataValues[0].map(clean);
    var dataIdIndex = dataHeaders.indexOf('student_id');
    var dataNameIndex = dataHeaders.indexOf('child_name');
    var dataUnitIndex = dataHeaders.indexOf('unit');
    var dataClassIndex = dataHeaders.indexOf('kelas');
    if ([dataIdIndex, dataNameIndex, dataUnitIndex, dataClassIndex].some(function(index) { return index < 0; })) {
      throw new Error('Kolom identitas Data tidak lengkap.');
    }

    var masterValues = masterSheet.getDataRange().getValues();
    var masterHeaders = masterValues[0].map(clean);
    var masterIdIndex = masterHeaders.indexOf('student_id');
    var masterUnitIndex = masterHeaders.indexOf('unit');
    var masterClassIndex = masterHeaders.indexOf('kelas');
    var masterContextsIndex = masterHeaders.indexOf('contexts_json');
    var masterUpdatedIndex = masterHeaders.indexOf('updated_at');
    if (masterIdIndex < 0) throw new Error('Kolom student_id MasterSantri tidak ditemukan.');

    var existingMasterRows = identityReadRowsV56(ss, 'MasterSantri').filter(function(row) {
      return nameKey(row.nama) === targetKey;
    });
    if (existingMasterRows.length > 1) {
      throw new Error('MasterSantri berubah sejak audit: lebih dari satu baris untuk Septian.');
    }

    var studentId = preview.studentIdYangSudahAda ||
      ('STU_' + Utilities.getUuid().replace(/-/g, ''));
    var now = new Date();
    var output = [];
    var updatedCount = 0;
    for (var i = 1; i < dataValues.length; i++) {
      var rowName = nameKey(dataValues[i][dataNameIndex]) === targetKey;
      var rowContext = clean(dataValues[i][dataUnitIndex]).toLowerCase() + '|' +
        clean(dataValues[i][dataClassIndex]).toLowerCase();
      var currentId = clean(dataValues[i][dataIdIndex]);
      if (rowName && allowed[rowContext]) {
        if (currentId && currentId !== studentId) {
          throw new Error('Konflik student_id pada Data baris ' + (i + 1));
        }
        if (!currentId) updatedCount++;
        currentId = studentId;
      }
      output.push([currentId]);
    }

    if (existingMasterRows.length === 1) {
      var masterRow = existingMasterRows[0];
      var currentMasterId = clean(masterRow.student_id);
      if (currentMasterId && currentMasterId !== studentId) {
        throw new Error('student_id MasterSantri berubah sejak audit.');
      }
      var savedContexts = [];
      try {
        var parsedContexts = JSON.parse(String(masterRow.contexts_json || '[]'));
        if (Array.isArray(parsedContexts)) savedContexts = parsedContexts.map(clean).filter(Boolean);
      } catch (err) {}
      approvedContexts.forEach(function(context) {
        var key = context.unit.toLowerCase() + '|' + context.kelas.toLowerCase();
        if (savedContexts.indexOf(key) === -1) savedContexts.push(key);
      });
      if (!currentMasterId) masterSheet.getRange(masterRow.__row, masterIdIndex + 1).setValue(studentId);
      if (masterUnitIndex >= 0 && !clean(masterRow.unit)) masterSheet.getRange(masterRow.__row, masterUnitIndex + 1).setValue('TPQ');
      if (masterClassIndex >= 0 && !clean(masterRow.kelas)) masterSheet.getRange(masterRow.__row, masterClassIndex + 1).setValue('A');
      if (masterContextsIndex >= 0) masterSheet.getRange(masterRow.__row, masterContextsIndex + 1).setValue(JSON.stringify(savedContexts));
      if (masterUpdatedIndex >= 0) masterSheet.getRange(masterRow.__row, masterUpdatedIndex + 1).setValue(now);
    } else {
      var newMaster = masterHeaders.map(function(header) {
        if (header === 'student_id') return studentId;
        if (header === 'nama') return targetName;
        if (header === 'unit') return 'TPQ';
        if (header === 'kelas') return 'A';
        if (header === 'status') return 'aktif';
        if (header === 'contexts_json') return JSON.stringify(approvedContexts.map(function(context) {
          return context.unit.toLowerCase() + '|' + context.kelas.toLowerCase();
        }));
        if (header === 'created_at' || header === 'updated_at') return now;
        return '';
      });
      masterSheet.appendRow(newMaster);
    }

    if (updatedCount) dataSheet.getRange(2, dataIdIndex + 1, output.length, 1).setValues(output);
    SpreadsheetApp.flush();

    return {
      ok: true,
      mode: 'APPLIED_MANUAL_IDENTITY_MAPPING',
      nama: targetName,
      student_id: studentId,
      konteksDisetujui: approvedContexts,
      masterSantri: existingMasterRows.length ? 'DIPERBARUI' : 'DIBUAT',
      barisDataDiberiStudentId: updatedCount,
      transaksiKeuanganTidakDiubah: true,
      fotoPencapaianDanAkunTidakDiubah: true,
      barisMasterDataTidakDihapus: true,
      pesan: 'Pemetaan diterapkan hanya pada TPQ A dan TKQ B. Transaksi tanpa konteks tetap tidak ditautkan.'
    };
  } catch (error) {
    return {
      ok: false,
      mode: 'MANUAL_IDENTITY_MAPPING_ERROR',
      pesan: 'Pemetaan terhenti. Tidak ada penghapusan data. Periksa hasil audit terbaru.',
      error: String(error && error.message ? error.message : error)
    };
  } finally {
    lock.releaseLock();
  }
}



/** Wrapper untuk menampilkan hasil audit di Execution log Apps Script. */
function jalankanAuditPemetaanManualAdibaV56() {
  var result = auditPemetaanManualAdibaV56();
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

function jalankanAuditPemetaanManualSeptianV56() {
  var result = auditPemetaanManualSeptianV56();
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

// ============================================================
// SKEMA SPREADSHEET & ROUTER HTTP
// ============================================================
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
  initSheet(ss, 'Data', [
    'child_name',
    'unit',
    'kelas',
    'guru',
    'type',
    'jilid_number',
    'page_from',
    'surah_number',
    'ayat_count',
    'fluency_stars',
    'date',
    'status',
    'juz',
    'tilawah_surah',
    'tilawah_ayat',
    'attendance_type',
    'attendance_status',
    'subject',
    'points',
    'points_note',
    'points_rule_name',
    'points_rule_active',
    'latitude',
    'longitude',
    'status_geofence',
    'record_id',
    'student_id',
    'guru_id'
  ]);
  initSheet(ss, 'KeuanganSantri', [
    'record_id',
    'date',
    'unit',
    'kelas',
    'child_name',
    'kategori',
    'nominal',
    'keterangan',
    'iuran_range',
    'input_by',
    'student_id'
  ]);
  initSheet(ss, 'BukuKas', ['record_id','date','jenis','kategori','nominal','keterangan','input_by']);
  initSheet(ss, 'RekapGaji', ['record_id','date','guru','periode','hadir_sistem','rincian_gaji','total_gaji','guru_id']);
  initSheet(ss, 'MasterKategori', ['record_id','jenis','kategori','aktif']);
  initSheet(ss, 'FotoSantri', ['record_id','child_name','drive_id','url','uploaded_at','student_id']);
  initSheet(ss, 'Pencapaian', ['record_id','child_name','tanggal','jenis','detail','drive_id','url','keterangan','student_id']);
  initSheet(ss, 'LogAktivitas', ['record_id','timestamp','user','aksi','sheet','detail']);
  initSheet(ss, 'AbsensiGuru', [
    'record_id',
    'date',
    'guru',
    'guru_id',
    'sesi',
    'posisi_1_peran',
    'posisi_1_kelas',
    'posisi_1_tarif',
    'posisi_1_murid',
    'posisi_2_peran',
    'posisi_2_kelas',
    'posisi_2_tarif',
    'posisi_2_murid',
    'posisi_3_peran',
    'posisi_3_kelas',
    'posisi_3_tarif',
    'posisi_3_murid',
    'posisi_4_peran',
    'posisi_4_kelas',
    'posisi_4_tarif',
    'posisi_4_murid',
    'pengganti_untuk',
    'pengganti_peran',
    'pengganti_kelas',
    'pengganti_tarif',
    'pengganti_2_untuk',
    'pengganti_2_peran',
    'pengganti_2_kelas',
    'pengganti_2_tarif',
    'total_fee',
    'latitude',
    'longitude',
    'status_geofence',
    'input_by',
    'catatan'
  ]);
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

// ============================================================
// OPERASI APLIKASI: LOGIN, ABSENSI, KEUANGAN, DAN DATA
// ============================================================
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
  // Metadata konteks dibaca dari MasterSantri; tidak ada sheet yang diubah.
  res.studentContexts = identityBuildLookupMapsV56(ss).studentContexts || {};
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


// Mencegah pembuatan baris master santri kedua untuk nama dan konteks yang sama.
// Pencocokan hanya mengabaikan besar-kecil huruf dan spasi berlebih; tanda baca
// tetap dipertahankan agar dua nama yang belum dikonfirmasi tidak tergabung.
function isDuplicateStudentMasterRecordV62(sheet, record) {
  if (!sheet || !record ||
      String(record.type || '').trim() ||
      String(record.attendance_type || '').trim() ||
      String(record.attendance_status || '').trim() ||
      !String(record.child_name || '').trim() ||
      !String(record.unit || '').trim() ||
      !String(record.kelas || '').trim()) return false;
  var data = sheet.getDataRange().getValues();
  if (data.length <= 1) return false;
  var headers = data[0].map(function(h) { return String(h || '').trim(); });
  var iName = headers.indexOf('child_name');
  var iUnit = headers.indexOf('unit');
  var iClass = headers.indexOf('kelas');
  var iType = headers.indexOf('type');
  var iAttendanceType = headers.indexOf('attendance_type');
  var iAttendanceStatus = headers.indexOf('attendance_status');
  if ([iName, iUnit, iClass, iType, iAttendanceType, iAttendanceStatus].some(function(i) { return i < 0; })) return false;
  function key(value) { return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase(); }
  var targetName = key(record.child_name), targetUnit = key(record.unit), targetClass = key(record.kelas);
  for (var i = 1; i < data.length; i++) {
    var row = data[i];
    if (String(row[iType] || '').trim()) continue;
    if (String(row[iAttendanceType] || '').trim() || String(row[iAttendanceStatus] || '').trim()) continue;
    if (key(row[iName]) === targetName && key(row[iUnit]) === targetUnit && key(row[iClass]) === targetClass) return true;
  }
  return false;
}

function saveSheetData(sheetName, record) {
  checkAndInitSheets();
  const errors = validateRecord(sheetName, record);
  if (errors.length > 0) return { error: 'VALIDASI', messages: errors };

  const ss = SpreadsheetApp.openByUrl(SHEET_URL);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return false;
  if (sheetName === 'Data' && isDuplicateStudentMasterRecordV62(sheet, record)) {
    return {
      error: 'DUPLIKAT_MASTER_SANTRI',
      message: String(record.child_name || '').trim() + ' sudah terdaftar pada ' +
        String(record.unit || '').trim() + ' kelas ' + String(record.kelas || '').trim() +
        '. Gunakan daftar yang sudah ada, bukan menambahkan siswa baru.'
    };
  }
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
  if (!record || !record.unit || !record.kelas || !session || session.role !== 'guru' ||
      (!session.nama_terkait && !session.guru_id && !session.username)) return false;
  var accessible = securityTeacherAssignedClassesV55(session);
  return !!accessible[String(record.unit).trim() + '|' + String(record.kelas).trim()];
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

/**
 * Semua guru dapat menggantikan tugas lintas kelas.
 * Daftar ini adalah konteks pembelajaran yang didukung aplikasi, bukan
 * daftar kelas pribadi berdasarkan guru yang tercatat di baris master.
 */
function securityTeacherAssignedClassesV55(session) {
  var classes = {};
  if (!session || session.role !== 'guru' ||
      (!session.guru_id && !session.nama_terkait && !session.username)) return classes;
  var supported = {
    PAUDQU: ['A', 'B'], TPQ: ['A', 'B', 'C'], TKQ: ['A', 'B'],
    RTQ: ['A', 'B', 'C'], Bimbel: ['Calistung', 'B. Inggris', 'Matematika']
  };
  Object.keys(supported).forEach(function(unit) {
    supported[unit].forEach(function(kelas) { classes[unit + '|' + kelas] = true; });
  });
  return classes;
}
function securityFilterTeacherDataV55(state, session) {
  var accessible = securityTeacherAssignedClassesV55(session);
  var allowedStudents = Object.create(null);
  var allowedStudentIds = Object.create(null);
  // Master santri pada seluruh konteks pembelajaran dapat dilihat semua guru.
  (state.data || []).forEach(function(row) {
    if (!row) return;
    var isStudentMaster = String(row.type || '').trim() === '' &&
      String(row.attendance_type || '').trim() === '' &&
      String(row.attendance_status || '').trim() === '' &&
      String(row.child_name || '').trim() && String(row.unit || '').trim() &&
      String(row.kelas || '').trim();
    if (!isStudentMaster) return;
    var key = String(row.unit).trim() + '|' + String(row.kelas).trim();
    if (!accessible[key]) return;
    var id = String(row.student_id || '').trim();
    var name = securityNormalizeNameV55(row.child_name);
    if (id) allowedStudentIds[id] = true;
    if (name) allowedStudents[name] = true;
  });
  state.data = (state.data || []).filter(function(row) {
    var type = String(row.type || '').trim();
    if (type.indexOf('Master') === 0 || type === 'Aturan Poin') return true;
    if (type === '' && row.child_name && row.unit && row.kelas)
      return !!accessible[String(row.unit).trim() + '|' + String(row.kelas).trim()];
    if (type === '' && row.guru)
      return securityTeacherIdentityMatchesV56(row.guru_id, row.guru, session);
    if (!row.unit || !row.kelas) return false;
    return !!accessible[String(row.unit).trim() + '|' + String(row.kelas).trim()];
  });
  state.fotoSantri = (state.fotoSantri || []).filter(function(row) {
    var id = String(row.student_id || '').trim();
    return id ? !!allowedStudentIds[id] : !!allowedStudents[securityNormalizeNameV55(row.child_name)];
  });
  state.pencapaian = (state.pencapaian || []).filter(function(row) {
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
          throw new Error('Kelas ' + className + ' tidak termasuk konteks pembelajaran yang didukung.');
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

    // Wali hanya menerima konteks untuk student_id yang sudah muncul pada
    // data anak yang memang lolos filter akses akun tersebut.
    var visibleStudentContexts = {};
    (state.data || []).forEach(function (row) {
      var id = String(row.student_id || '').trim();
      var contexts = id && state.studentContexts ? state.studentContexts[id] : null;
      if (id && Array.isArray(contexts)) visibleStudentContexts[id] = contexts.slice();
    });
    state.studentContexts = visibleStudentContexts;
  } else if (role === 'guru') {
    // Profil Santri tidak tersedia bagi Guru; jangan kirim metadata identitas.
    state.studentContexts = {};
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


/**
 * AUDIT INVENTARIS IDENTITAS SANTRI — V57 (READ-ONLY)
 *
 * Tujuan:
 * - Menginventarisasi ID permanen yang sudah ada.
 * - Membandingkan baris master Data dengan MasterSantri.
 * - Memetakan konteks unit/kelas dan riwayat pada semua sheet santri.
 * - Menandai nama dengan banyak konteks sebagai kandidat verifikasi,
 *   bukan otomatis menyimpulkan bahwa itu satu anak atau anak berbeda.
 *
 * PENTING:
 * - Tidak memanggil checkAndInitSheets().
 * - Tidak membuat ID, sheet, atau baris.
 * - Tidak menulis, mengubah, memindahkan, atau menghapus data.
 * - Pengelompokan awal memakai nama normalisasi hanya untuk AUDIT.
 *   Keputusan penyatuan identitas tetap memerlukan bukti ID/konteks/verifikasi.
 *
 * Jalankan: auditInventarisIdentitasSantriV57()
 * Halaman berikutnya: auditInventarisIdentitasSantriV57(nextOffset, 15)
 */

/**
 * Keanggotaan lintas konteks yang telah dikonfirmasi langsung oleh pemilik data.
 * Semua kunci harus sudah berbentuk hasil securityNormalizeNameV55 /
 * identityNormalizeStudentKeyV56. Daftar ini hanya bukti konfirmasi, bukan
 * perintah untuk menulis data.
 */
// ============================================================
// AUDIT & PEMETAAN IDENTITAS SANTRI LANJUTAN
// ============================================================
function identityConfirmedContextsV58() {
  return {
    'abyan reyno safaraz': ['paudqu|b', 'tkq|b'],
    'adhinata prasetya azhari': ['paudqu|b', 'tkq|b'],
    'adhitama prasetya azhari': ['paudqu|b', 'tkq|b'],
    'alesha mehrunisa wasifa': ['paudqu|a', 'tkq|a'],
    'al hazyf yusuf firdaus': ['tpq|b'],
    'ali al uraidhy': ['bimbel|calistung', 'paudqu|b', 'tkq|b'],
    'arthiara nadeera aura rizky': ['tpq|c'],
    'muhammad abidzar al ghifari': ['paudqu|a', 'tkq|a'],
    'adiba sabrina ghania': ['bimbel|calistung', 'tpq|a'],
    'septian sugiharto': ['tpq|a', 'tkq|b']
  };
}

function auditInventarisIdentitasSantriV57(offset, limit, ringkas) {
  var start = Math.max(0, Math.floor(Number(offset) || 0));
  var pageSize = Math.min(20, Math.max(1, Math.floor(Number(limit) || 15)));
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);

  function clean(value) {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value.toISOString();
    return String(value).trim();
  }

  function readRows(sheetName) {
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet || sheet.getLastRow() < 2) {
      return { exists: !!sheet, headers: [], rows: [] };
    }
    var values = sheet.getDataRange().getValues();
    var headers = values[0].map(function(h) { return clean(h); });
    var rows = values.slice(1).map(function(valuesRow, index) {
      var row = { __row: index + 2 };
      headers.forEach(function(header, column) {
        if (header) row[header] = valuesRow[column];
      });
      return row;
    });
    return { exists: true, headers: headers, rows: rows };
  }

  var sourceNames = ['Data', 'MasterSantri', 'KeuanganSantri', 'FotoSantri', 'Pencapaian'];
  var sourceData = {};
  sourceNames.forEach(function(name) { sourceData[name] = readRows(name); });

  var groups = Object.create(null);
  var perSheet = {};
  var idToNames = Object.create(null);
  var invalidContextsJson = [];

  sourceNames.forEach(function(name) {
    perSheet[name] = {
      sheetDitemukan: sourceData[name].exists,
      totalBaris: sourceData[name].rows.length,
      barisDenganNama: 0,
      barisDenganStudentId: 0,
      barisTanpaStudentId: 0,
      barisTanpaKonteks: 0
    };
  });

  function getGroup(name) {
    var displayName = clean(name);
    var key = identityNormalizeStudentKeyV56(displayName, '', '');
    if (!key) return null;
    if (!groups[key]) {
      groups[key] = {
        key: key,
        nama: displayName,
        variasiNama: [],
        contexts: Object.create(null),
        sumber: {},
        idsBySource: {},
        allStudentIds: Object.create(null),
        masterDataRows: 0,
        masterSantriRows: 0,
        dataAttendanceRows: 0,
        dataHistoryRows: 0,
        rowsWithoutContext: 0,
        recordIds: Object.create(null),
        samples: {}
      };
    }
    var group = groups[key];
    if (group.variasiNama.indexOf(displayName) === -1) group.variasiNama.push(displayName);
    return group;
  }

  function addContext(group, unit, kelas, source, isMaster, membershipOnly) {
    var unitValue = clean(unit);
    var classValue = clean(kelas);
    if (!unitValue || !classValue) {
      if (!membershipOnly) group.rowsWithoutContext++;
      return;
    }
    var contextKey = unitValue.toLowerCase() + '|' + classValue.toLowerCase();
    if (!group.contexts[contextKey]) {
      group.contexts[contextKey] = {
        unit: unitValue,
        kelas: classValue,
        jumlahBaris: 0,
        jumlahBarisMasterData: 0,
        sumber: Object.create(null),
        namaTersimpan: Object.create(null),
        terdaftarDalamContextsJson: false
      };
    }
    var context = group.contexts[contextKey];
    if (membershipOnly) {
      context.terdaftarDalamContextsJson = true;
      return;
    }
    context.jumlahBaris++;
    context.sumber[source] = (context.sumber[source] || 0) + 1;
    if (isMaster) context.jumlahBarisMasterData++;
  }

  function addRow(source, row, nameField, isMasterData, subtype) {
    var name = clean(row[nameField]);
    if (!name) return;
    var group = getGroup(name);
    if (!group) return;

    var id = clean(row.student_id);
    var recordId = clean(row.record_id);
    var unit = clean(row.unit);
    var kelas = clean(row.kelas);

    perSheet[source].barisDenganNama++;
    if (id) {
      perSheet[source].barisDenganStudentId++;
      group.allStudentIds[id] = true;
      if (!group.idsBySource[source]) group.idsBySource[source] = Object.create(null);
      group.idsBySource[source][id] = true;
      if (!idToNames[id]) idToNames[id] = Object.create(null);
      idToNames[id][group.key] = true;
    } else {
      perSheet[source].barisTanpaStudentId++;
    }

    group.sumber[source] = (group.sumber[source] || 0) + 1;
    if (!group.samples[source]) group.samples[source] = [];
    if (group.samples[source].length < 8) {
      group.samples[source].push({
        baris: row.__row,
        record_id: recordId,
        student_id: id,
        unit: unit,
        kelas: kelas,
        kategoriBaris: subtype || ''
      });
    }

    if (recordId) group.recordIds[recordId] = true;
    var hasContext = !!unit && !!kelas;
    if (!hasContext) perSheet[source].barisTanpaKonteks++;
    addContext(group, unit, kelas, source, !!isMasterData);
    if (unit && kelas) {
      var contextKeyForName = unit.toLowerCase() + '|' + kelas.toLowerCase();
      var contextForName = group.contexts[contextKeyForName];
      if (contextForName && !contextForName.namaTersimpan[name]) {
        contextForName.namaTersimpan[name] = true;
      }
    }

    if (source === 'Data') {
      if (isMasterData) group.masterDataRows++;
      else if (subtype === 'absensi') group.dataAttendanceRows++;
      else group.dataHistoryRows++;
    }
    if (source === 'MasterSantri') group.masterSantriRows++;
  }

  sourceData.Data.rows.forEach(function(row) {
    var hasAttendanceMarker = !!clean(row.attendance_type) || !!clean(row.attendance_status);
    var isMaster = !clean(row.type) &&
      !hasAttendanceMarker &&
      !!clean(row.child_name) &&
      !!clean(row.unit) &&
      !!clean(row.kelas);
    var subtype = isMaster ? 'master' : (hasAttendanceMarker ? 'absensi' : 'riwayat');
    addRow('Data', row, 'child_name', isMaster, subtype);
  });

  sourceData.MasterSantri.rows.forEach(function(row) {
    addRow('MasterSantri', row, 'nama', false, 'master_identitas');
    var group = getGroup(row.nama);
    if (!group) return;
    var id = clean(row.student_id);
    var parsedContexts = [];
    var rawContexts = clean(row.contexts_json);
    if (rawContexts) {
      try {
        var value = JSON.parse(rawContexts);
        if (Array.isArray(value)) parsedContexts = value;
        else invalidContextsJson.push({ baris: row.__row, nama: clean(row.nama), alasan: 'contexts_json bukan array' });
      } catch (error) {
        invalidContextsJson.push({ baris: row.__row, nama: clean(row.nama), alasan: 'contexts_json tidak valid JSON' });
      }
    }
    parsedContexts.forEach(function(contextValue) {
      var value = clean(contextValue);
      var parts = value.split('|');
      if (parts.length >= 2 && parts[0] && parts[1]) {
        addContext(group, parts[0], parts.slice(1).join('|'), 'MasterSantri.contexts_json', false, true);
      }
    });
    // Pastikan konteks utama pada baris MasterSantri juga tercatat.
    // Duplikasi konteks tidak menambah jumlah baris; addContext menambah hanya pada objek yang sama.
    if (id && !group.allStudentIds[id]) group.allStudentIds[id] = true;
  });

  sourceData.KeuanganSantri.rows.forEach(function(row) {
    addRow('KeuanganSantri', row, 'child_name', false, 'transaksi_keuangan');
  });
  sourceData.FotoSantri.rows.forEach(function(row) {
    addRow('FotoSantri', row, 'child_name', false, 'foto_tanpa_konteks_sheet');
  });
  sourceData.Pencapaian.rows.forEach(function(row) {
    addRow('Pencapaian', row, 'child_name', false, 'pencapaian_tanpa_konteks_sheet');
  });

  function keys(object) {
    return Object.keys(object || {}).sort();
  }

  var allGroups = Object.keys(groups).map(function(key) {
    var group = groups[key];
    var contextKeys = keys(group.contexts);
    var contexts = contextKeys.map(function(contextKey) {
      var context = group.contexts[contextKey];
      return {
        konteks: context.unit + '|' + context.kelas,
        unit: context.unit,
        kelas: context.kelas,
        namaTersimpan: keys(context.namaTersimpan),
        jumlahBaris: context.jumlahBaris,
        jumlahBarisMasterData: context.jumlahBarisMasterData,
        sumber: context.sumber,
        terdaftarDalamContextsJson: context.terdaftarDalamContextsJson
      };
    });
    var commonExactNames = [];
    if (contexts.length > 1 && contexts.every(function(context) { return context.namaTersimpan.length > 0; })) {
      commonExactNames = contexts[0].namaTersimpan.filter(function(candidate) {
        return contexts.every(function(context) { return context.namaTersimpan.indexOf(candidate) !== -1; });
      });
    }
    var unitSet = Object.create(null);
    contexts.forEach(function(context) { unitSet[context.unit.toLowerCase()] = true; });
    var distinctUnitCount = Object.keys(unitSet).length;
    var ids = keys(group.allStudentIds);
    var idsBySource = {};
    Object.keys(group.idsBySource).forEach(function(source) {
      idsBySource[source] = keys(group.idsBySource[source]);
    });
    var status;
    if (ids.length > 1) status = 'KONFLIK_LEBIH_DARI_SATU_STUDENT_ID';
    else if (ids.length === 1 && group.masterSantriRows > 0) status = 'SUDAH_MEMILIKI_STUDENT_ID';
    else if (ids.length === 1) status = 'ADA_ID_DI_RIWAYAT_TAPI_MASTER_SANTRI_BELUM_ADA';
    else if (!group.masterDataRows) status = 'BELUM_ADA_BARIS_MASTER_DATA';
    else if (contexts.length > 1) status = 'BELUM_ADA_ID_MULTI_KONTEKS_PERLU_VERIFIKASI';
    else if (group.masterDataRows > 1) status = 'BELUM_ADA_ID_MASTER_BERULANG_PERLU_VERIFIKASI';
    else status = 'BELUM_ADA_ID_KANDIDAT_MASTER_TUNGGAL';

    var rekomendasiPengelompokan = 'SATU_KONTEKS_ATAU_BELUM_CUKUP_BUKTI';
    if (ids.length > 1) rekomendasiPengelompokan = 'JANGAN_GABUNG_KONFLIK_STUDENT_ID';
    else if (contexts.length > 1 && distinctUnitCount > 1 && commonExactNames.length > 0) {
      rekomendasiPengelompokan = 'KEMUNGKINAN_BESAR_SATU_ANAK_NAMA_PERSIS_LINTAS_LEMBAGA';
    } else if (contexts.length > 1 && distinctUnitCount > 1) {
      rekomendasiPengelompokan = 'NAMA_COCOK_SETELAH_NORMALISASI_VARIASI_PERLU_DILIHAT';
    } else if (contexts.length > 1) {
      rekomendasiPengelompokan = 'MULTI_KELAS_PERLU_DITINJAU';
    }

    var konfirmasiPengguna = [];
    var confirmedByUser = identityConfirmedContextsV58();
    var confirmedContexts = confirmedByUser[group.key] || [];
    if (confirmedContexts.length && confirmedContexts.every(function(ctx) {
      return contextKeys.indexOf(ctx) !== -1;
    })) konfirmasiPengguna = confirmedContexts.slice();

    return {
      nama: group.nama,
      variasiNama: group.variasiNama,
      statusAudit: status,
      rekomendasiPengelompokan: rekomendasiPengelompokan,
      namaPersisSamaPadaSemuaKonteks: commonExactNames,
      jumlahLembagaBerbeda: distinctUnitCount,
      konfirmasiKonteksOlehPengguna: konfirmasiPengguna,
      jumlahStudentIdUnik: ids.length,
      studentIds: ids,
      studentIdsPerSheet: idsBySource,
      jumlahKonteks: contexts.length,
      konteks: contexts,
      jumlahBarisMasterData: group.masterDataRows,
      jumlahBarisMasterSantri: group.masterSantriRows,
      jumlahBarisAbsensiData: group.dataAttendanceRows,
      jumlahBarisRiwayatData: group.dataHistoryRows,
      jumlahBarisTanpaKonteks: group.rowsWithoutContext,
      jumlahRecordIdUnik: keys(group.recordIds).length,
      jumlahBarisPerSumber: group.sumber,
      contohBaris: group.samples
    };
  }).sort(function(a, b) {
    return a.nama.localeCompare(b.nama, 'id');
  });

  var idDipakaiBanyakNama = Object.keys(idToNames).map(function(id) {
    var nameKeys = keys(idToNames[id]);
    if (nameKeys.length <= 1) return null;
    return { student_id: id, jumlahNamaNormalisasi: nameKeys.length, namaNormalisasi: nameKeys };
  }).filter(Boolean);

  var counts = {
    kandidatNamaNormalisasi: allGroups.length,
    kandidatDenganBarisMasterData: allGroups.filter(function(g) { return g.jumlahBarisMasterData > 0; }).length,
    kandidatLintasKonteks: allGroups.filter(function(g) { return g.jumlahKonteks > 1; }).length,
    kandidatNamaPersisSamaLintasLembaga: allGroups.filter(function(g) { return g.rekomendasiPengelompokan === 'KEMUNGKINAN_BESAR_SATU_ANAK_NAMA_PERSIS_LINTAS_LEMBAGA'; }).length,
    kandidatVariasiNamaLintasLembaga: allGroups.filter(function(g) { return g.rekomendasiPengelompokan === 'NAMA_COCOK_SETELAH_NORMALISASI_VARIASI_PERLU_DILIHAT'; }).length,
    kandidatSudahDikonfirmasiPengguna: allGroups.filter(function(g) { return g.konfirmasiKonteksOlehPengguna && g.konfirmasiKonteksOlehPengguna.length > 0; }).length,
    kandidatSudahMemilikiId: allGroups.filter(function(g) { return g.statusAudit === 'SUDAH_MEMILIKI_STUDENT_ID'; }).length,
    kandidatIdHanyaDiRiwayatTanpaMasterSantri: allGroups.filter(function(g) { return g.statusAudit === 'ADA_ID_DI_RIWAYAT_TAPI_MASTER_SANTRI_BELUM_ADA'; }).length,
    kandidatKonflikId: allGroups.filter(function(g) { return g.statusAudit === 'KONFLIK_LEBIH_DARI_SATU_STUDENT_ID'; }).length,
    kandidatBelumAdaId: allGroups.filter(function(g) { return g.jumlahStudentIdUnik === 0; }).length,
    kandidatBelumAdaIdMultiKonteks: allGroups.filter(function(g) { return g.statusAudit === 'BELUM_ADA_ID_MULTI_KONTEKS_PERLU_VERIFIKASI'; }).length,
    studentIdUnikDalamMasterSantri: keys((function() {
      var ids = Object.create(null);
      sourceData.MasterSantri.rows.forEach(function(row) {
        var id = clean(row.student_id);
        if (id) ids[id] = true;
      });
      return ids;
    })()).length,
    studentIdDipakaiOlehLebihDariSatuNama: idDipakaiBanyakNama.length,
    contextsJsonTidakValid: invalidContextsJson.length
  };

  var page = allGroups.slice(start, start + pageSize);
  var nextOffset = start + page.length < allGroups.length ? start + page.length : null;
  var compact = ringkas === true;
  var compactData = page.map(function(item) {
    return {
      nama: item.nama,
      status: item.statusAudit,
      rekomendasi: item.rekomendasiPengelompokan,
      namaSamaDiSemuaLembaga: item.namaPersisSamaPadaSemuaKonteks,
      konteks: item.konteks.map(function(context) { return context.konteks; }),
      studentId: item.studentIds.length ? item.studentIds.join(',') : '-',
      barisMaster: item.jumlahBarisMasterData,
      absensi: item.jumlahBarisAbsensiData,
      riwayat: item.jumlahBarisRiwayatData,
      keuangan: item.jumlahBarisPerSumber.KeuanganSantri || 0,
      sudahDikonfirmasi: item.konfirmasiKonteksOlehPengguna.length > 0
    };
  });
  var result = compact ? {
    ok: true,
    mode: 'READ_ONLY_STUDENT_IDENTITY_INVENTORY_V57_COMPACT',
    spreadsheetDiubah: false,
    idDibuatAtauDiubah: false,
    counts: counts,
    offset: start,
    limit: pageSize,
    nextOffset: nextOffset,
    totalKandidat: allGroups.length,
    data: compactData
  } : {
    ok: true,
    mode: 'READ_ONLY_STUDENT_IDENTITY_INVENTORY_V57',
    spreadsheetDiubah: false,
    sheetDibuat: false,
    idDibuatAtauDiubah: false,
    catatan: [
      'Pengelompokan nama hanya untuk inventarisasi; nama yang sama lintas unit/kelas belum tentu satu anak.',
      'Konteks PAUDQU A dan TKQ A dapat menjadi dua keanggotaan untuk satu student_id, tetapi perlu bukti identitas yang disetujui.',
      'Student ID yang sudah ada tidak diubah atau digabung oleh audit ini.'
    ],
    counts: counts,
    ringkasanPerSheet: perSheet,
    idDipakaiBanyakNama: idDipakaiBanyakNama,
    contextsJsonTidakValid: invalidContextsJson,
    offset: start,
    limit: pageSize,
    jumlahDitampilkan: page.length,
    nextOffset: nextOffset,
    totalKandidat: allGroups.length,
    data: page
  };

  Logger.log(compact ? JSON.stringify(result) : JSON.stringify(result, null, 2));
  return result;
}

/**
 * Wrapper tanpa parameter agar empat halaman audit ringkas muncul
 * pada daftar fungsi yang dapat dipilih di menu Run Apps Script.
 * Semua pemanggilan tetap READ-ONLY.
 */
function jalankanAuditIdentitasSantriRingkasHalaman1V57() {
  return auditInventarisIdentitasSantriV57(0, 15, true);
}

function jalankanAuditIdentitasSantriRingkasHalaman2V57() {
  return auditInventarisIdentitasSantriV57(15, 15, true);
}

function jalankanAuditIdentitasSantriRingkasHalaman3V57() {
  return auditInventarisIdentitasSantriV57(30, 15, true);
}

function jalankanAuditIdentitasSantriRingkasHalaman4V57() {
  return auditInventarisIdentitasSantriV57(45, 15, true);
}


/**
 * PRATINJAU KHUSUS PROFIL MUHAMMAD ARSHA ALVARENDRA — V58 (READ-ONLY)
 *
 * Muhammad Arsha memiliki riwayat di Bimbel Calistung dan TKQ B, tetapi audit
 * inventaris menemukan nol baris master di sheet Data. Fungsi ini memeriksa
 * Data, MasterSantri, KeuanganSantri, FotoSantri, dan Pencapaian secara terpisah.
 *
 * Penting:
 * - Tidak memanggil getAllAppState() karena jalur itu dapat mengisi record_id lama.
 * - Tidak membuat ID, sheet, baris, atau mengubah/menghapus data.
 * - Merinci kandidat Data/KeuanganSantri per halaman agar setiap baris dapat ditinjau.
 * - Menghitung kebutuhan baris master Data per konteks dan keberadaan MasterSantri.
 */
function auditPratinjauProfilMuhammadArshaV58(offset, limit) {
  var start = Math.max(0, Math.floor(Number(offset) || 0));
  var pageSize = Math.min(20, Math.max(1, Math.floor(Number(limit) || 20)));
  var targetName = 'Muhammad Arsha Alvarendra';
  var targetKey = identityNormalizeStudentKeyV56(targetName, '', '');
  var approvedContexts = [
    { unit: 'Bimbel', kelas: 'Calistung' },
    { unit: 'TKQ', kelas: 'B' }
  ];
  var allowed = Object.create(null);
  approvedContexts.forEach(function(context) {
    allowed[context.unit.toLowerCase() + '|' + context.kelas.toLowerCase()] = true;
  });

  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var sheetNames = ['Data', 'KeuanganSantri', 'MasterSantri', 'FotoSantri', 'Pencapaian'];
  var rowsBySheet = {};
  var missingSheets = [];
  sheetNames.forEach(function(name) {
    if (!ss.getSheetByName(name)) missingSheets.push(name);
    rowsBySheet[name] = identityReadRowsV56(ss, name);
  });

  function clean(value) {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value.toISOString();
    return String(value).trim();
  }
  function nameKey(value) {
    return identityNormalizeStudentKeyV56(value, '', '');
  }
  function contextKey(row) {
    return clean(row.unit).toLowerCase() + '|' + clean(row.kelas).toLowerCase();
  }
  function unique(values) {
    var seen = Object.create(null);
    return values.map(clean).filter(function(value) {
      if (!value || seen['ID:' + value]) return false;
      seen['ID:' + value] = true;
      return true;
    });
  }
  function isMasterDataRow(row) {
    return !clean(row.type) &&
      !clean(row.attendance_type) &&
      !clean(row.attendance_status) &&
      !!clean(row.child_name) &&
      !!clean(row.unit) &&
      !!clean(row.kelas);
  }
  function isAttendanceRow(row) {
    return !!clean(row.attendance_type) || !!clean(row.attendance_status);
  }
  function countsByContext(rows) {
    var counts = Object.create(null);
    rows.forEach(function(row) {
      var key = contextKey(row) || '(konteks kosong)';
      counts[key] = (counts[key] || 0) + 1;
    });
    return Object.keys(counts).sort().map(function(key) {
      return { konteks: key, jumlah: counts[key] };
    });
  }

  var dataRows = rowsBySheet.Data;
  var financeRows = rowsBySheet.KeuanganSantri;
  var masterRows = rowsBySheet.MasterSantri;
  var photoRows = rowsBySheet.FotoSantri;
  var achievementRows = rowsBySheet.Pencapaian;

  var sameNameData = dataRows.filter(function(row) {
    return nameKey(row.child_name) === targetKey;
  });
  var scopedData = sameNameData.filter(function(row) { return !!allowed[contextKey(row)]; });
  var outsideData = sameNameData.filter(function(row) { return !allowed[contextKey(row)]; });
  var dataMasters = scopedData.filter(isMasterDataRow);
  var dataAttendance = scopedData.filter(isAttendanceRow);
  var dataHistory = scopedData.filter(function(row) {
    return !isMasterDataRow(row) && !isAttendanceRow(row) && !!clean(row.type);
  });
  var dataUnclassified = scopedData.filter(function(row) {
    return !isMasterDataRow(row) && !isAttendanceRow(row) && !clean(row.type);
  });

  var sameNameFinance = financeRows.filter(function(row) {
    return nameKey(row.child_name) === targetKey;
  });
  var scopedFinance = sameNameFinance.filter(function(row) {
    return !!allowed[contextKey(row)];
  });
  var financeWithoutContext = sameNameFinance.filter(function(row) {
    return !clean(row.unit) || !clean(row.kelas);
  });
  var financeOutside = sameNameFinance.filter(function(row) {
    return !!clean(row.unit) && !!clean(row.kelas) && !allowed[contextKey(row)];
  });

  var sameNameMaster = masterRows.filter(function(row) {
    return nameKey(row.nama) === targetKey;
  });
  var sameNamePhotos = photoRows.filter(function(row) {
    return nameKey(row.child_name) === targetKey;
  });
  var sameNameAchievements = achievementRows.filter(function(row) {
    return nameKey(row.child_name) === targetKey;
  });

  var conflicts = [];
  var warnings = [];
  if (missingSheets.indexOf('Data') !== -1 ||
      missingSheets.indexOf('KeuanganSantri') !== -1 ||
      missingSheets.indexOf('MasterSantri') !== -1) {
    conflicts.push({ kode: 'SHEET_IDENTITAS_WAJIB_TIDAK_DITEMUKAN', sheet: missingSheets });
  }
  if (outsideData.length) conflicts.push({
    kode: 'DATA_DI_LUAR_KONTEKS_DISETUJUI',
    jumlah: outsideData.length,
    konteks: countsByContext(outsideData)
  });
  if (financeOutside.length) conflicts.push({
    kode: 'KEUANGAN_DI_LUAR_KONTEKS_DISETUJUI',
    jumlah: financeOutside.length,
    konteks: countsByContext(financeOutside)
  });
  if (sameNameMaster.length > 1) conflicts.push({
    kode: 'MASTER_SANTRI_BERULANG',
    jumlah: sameNameMaster.length,
    baris: sameNameMaster.map(function(row) { return row.__row; })
  });
  if (dataUnclassified.length) warnings.push({
    kode: 'BARIS_DATA_BELUM_TERKLASIFIKASI',
    jumlah: dataUnclassified.length,
    baris: dataUnclassified.map(function(row) { return row.__row; })
  });
  if (financeWithoutContext.length) warnings.push({
    kode: 'TRANSAKSI_TANPA_KONTEKS_TIDAK_AKAN_DITAUTKAN',
    jumlah: financeWithoutContext.length,
    baris: financeWithoutContext.map(function(row) { return row.__row; })
  });

  var expectedContextsMissing = approvedContexts.filter(function(context) {
    var key = context.unit.toLowerCase() + '|' + context.kelas.toLowerCase();
    return !scopedData.some(function(row) { return contextKey(row) === key; });
  });
  if (expectedContextsMissing.length) conflicts.push({
    kode: 'KONTEKS_YANG_DISETUJUI_TIDAK_DITEMUKAN_DI_DATA',
    konteks: expectedContextsMissing.map(function(context) {
      return context.unit + '|' + context.kelas;
    })
  });

  var masterContextKeys = [];
  var invalidMasterContexts = [];
  sameNameMaster.forEach(function(row) {
    var baseContext = contextKey(row);
    if (baseContext !== '|' && masterContextKeys.indexOf(baseContext) === -1) {
      masterContextKeys.push(baseContext);
    }
    var rawContexts = clean(row.contexts_json);
    if (!rawContexts) return;
    try {
      var parsed = JSON.parse(rawContexts);
      if (!Array.isArray(parsed)) {
        invalidMasterContexts.push({ baris: row.__row, alasan: 'contexts_json bukan array' });
        return;
      }
      parsed.forEach(function(value) {
        var context = clean(value).toLowerCase();
        if (!context) return;
        if (masterContextKeys.indexOf(context) === -1) masterContextKeys.push(context);
      });
    } catch (error) {
      invalidMasterContexts.push({ baris: row.__row, alasan: 'contexts_json tidak valid JSON' });
    }
  });
  if (invalidMasterContexts.length) conflicts.push({
    kode: 'CONTEXTS_JSON_TIDAK_VALID',
    rincian: invalidMasterContexts
  });
  var outsideMasterContexts = masterContextKeys.filter(function(context) {
    return !allowed[context];
  });
  if (outsideMasterContexts.length) conflicts.push({
    kode: 'KONTEKS_MASTER_SANTRI_DI_LUAR_PERSETUJUAN',
    konteks: outsideMasterContexts
  });

  var allIds = unique(
    sameNameData.map(function(row) { return row.student_id; })
      .concat(sameNameFinance.map(function(row) { return row.student_id; }))
      .concat(sameNameMaster.map(function(row) { return row.student_id; }))
      .concat(sameNamePhotos.map(function(row) { return row.student_id; }))
      .concat(sameNameAchievements.map(function(row) { return row.student_id; }))
  );
  if (allIds.length > 1) conflicts.push({
    kode: 'LEBIH_DARI_SATU_STUDENT_ID',
    studentIds: allIds
  });

  // ID hanya dianggap kandidat yang dapat dipakai ulang bila juga ditemukan
  // pada baris dengan konteks yang disetujui, bukan hanya pada media/transaksi
  // tanpa konteks.
  var hasApprovedMasterContext = masterContextKeys.some(function(context) {
    return !!allowed[context];
  });
  var contextualIds = unique(
    scopedData.map(function(row) { return row.student_id; })
      .concat(scopedFinance.map(function(row) { return row.student_id; }))
      .concat(hasApprovedMasterContext
        ? sameNameMaster.map(function(row) { return row.student_id; })
        : [])
  );
  var candidateId = contextualIds.length === 1 ? contextualIds[0] : '';
  if (allIds.length === 1 && candidateId !== allIds[0]) conflicts.push({
    kode: 'STUDENT_ID_TIDAK_DAPAT_DIVERIFIKASI_DENGAN_KONTEKS',
    student_id: allIds[0]
  });
  if (candidateId) {
    var collisionSources = [
      { sheet: 'Data', rows: dataRows, nameField: 'child_name' },
      { sheet: 'KeuanganSantri', rows: financeRows, nameField: 'child_name' },
      { sheet: 'MasterSantri', rows: masterRows, nameField: 'nama' },
      { sheet: 'FotoSantri', rows: photoRows, nameField: 'child_name' },
      { sheet: 'Pencapaian', rows: achievementRows, nameField: 'child_name' }
    ];
    var collisions = [];
    collisionSources.forEach(function(source) {
      source.rows.forEach(function(row) {
        if (clean(row.student_id) === candidateId && nameKey(row[source.nameField]) !== targetKey) {
          collisions.push({
            sheet: source.sheet,
            baris: row.__row,
            nama: clean(row[source.nameField])
          });
        }
      });
    });
    if (collisions.length) conflicts.push({
      kode: 'STUDENT_ID_DIPAKAI_IDENTITAS_LAIN',
      student_id: candidateId,
      rincian: collisions.slice(0, 20)
    });
  }

  var requiredHeaders = {
    Data: ['record_id', 'child_name', 'unit', 'kelas', 'type', 'attendance_type', 'attendance_status', 'student_id'],
    KeuanganSantri: ['record_id', 'child_name', 'unit', 'kelas', 'student_id'],
    MasterSantri: ['student_id', 'nama', 'unit', 'kelas', 'status', 'contexts_json', 'created_at', 'updated_at']
  };
  var missingColumns = [];
  Object.keys(requiredHeaders).forEach(function(sheetName) {
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet) return;
    var lastColumn = sheet.getLastColumn();
    var headers = lastColumn > 0
      ? sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(clean)
      : [];
    requiredHeaders[sheetName].forEach(function(header) {
      if (headers.indexOf(header) === -1) {
        missingColumns.push({ sheet: sheetName, kolom: header });
      }
    });
  });
  if (missingColumns.length) conflicts.push({
    kode: 'KOLOM_IDENTITAS_WAJIB_TIDAK_DITEMUKAN',
    rincian: missingColumns
  });

  var rowsByContext = approvedContexts.map(function(context) {
    var key = context.unit.toLowerCase() + '|' + context.kelas.toLowerCase();
    var contextData = scopedData.filter(function(row) { return contextKey(row) === key; });
    var contextFinance = scopedFinance.filter(function(row) { return contextKey(row) === key; });
    var contextMasters = dataMasters.filter(function(row) { return contextKey(row) === key; });
    return {
      konteks: context.unit + '|' + context.kelas,
      jumlahData: contextData.length,
      jumlahMasterData: contextMasters.length,
      jumlahAbsensi: contextData.filter(isAttendanceRow).length,
      jumlahRiwayat: contextData.filter(function(row) {
        return !isMasterDataRow(row) && !isAttendanceRow(row) && !!clean(row.type);
      }).length,
      jumlahKeuangan: contextFinance.length,
      barisMasterDataPerluDibuat: contextMasters.length === 0 ? 1 : 0
    };
  });

  var duplicateMasterDataContexts = rowsByContext.filter(function(item) {
    return item.jumlahMasterData > 1;
  });
  if (duplicateMasterDataContexts.length) conflicts.push({
    kode: 'BARIS_MASTER_DATA_BERULANG_DALAM_KONTEKS',
    rincian: duplicateMasterDataContexts
  });

  var detailRows = [];
  sameNameData.forEach(function(row) {
    var category = isMasterDataRow(row) ? 'MASTER_DATA'
      : (isAttendanceRow(row) ? 'ABSENSI'
      : (clean(row.type) ? 'RIWAYAT' : 'BELUM_TERKLASIFIKASI'));
    detailRows.push({
      sumber: 'Data',
      prioritasSumber: 1,
      baris: row.__row,
      record_id: clean(row.record_id),
      nama: clean(row.child_name),
      unit: clean(row.unit),
      kelas: clean(row.kelas),
      student_id: clean(row.student_id),
      jenisBaris: category,
      type: clean(row.type),
      attendance_type: clean(row.attendance_type),
      attendance_status: clean(row.attendance_status),
      tanggal: clean(row.date)
    });
  });
  sameNameFinance.forEach(function(row) {
    detailRows.push({
      sumber: 'KeuanganSantri',
      prioritasSumber: 2,
      baris: row.__row,
      record_id: clean(row.record_id),
      nama: clean(row.child_name),
      unit: clean(row.unit),
      kelas: clean(row.kelas),
      student_id: clean(row.student_id),
      jenisBaris: 'TRANSAKSI_KEUANGAN',
      kategori: clean(row.kategori),
      tanggal: clean(row.date)
    });
  });
  detailRows.sort(function(a, b) {
    return a.prioritasSumber - b.prioritasSumber || a.baris - b.baris;
  });
  var page = detailRows.slice(start, start + pageSize).map(function(row) {
    var copy = Object.assign({}, row);
    delete copy.prioritasSumber;
    return copy;
  });
  var nextOffset = start + page.length < detailRows.length ? start + page.length : null;

  return {
    ok: true,
    mode: 'READ_ONLY_SPECIAL_IDENTITY_PREVIEW_V58',
    nama: targetName,
    kunciIdentitasTerkonfirmasi: targetKey,
    konteksDisetujui: approvedContexts,
    spreadsheetDiubah: false,
    sheetDibuat: false,
    idDibuatAtauDiubah: false,
    ringkasan: {
      jumlahBarisDataBernamaSama: sameNameData.length,
      jumlahBarisDataDalamKonteksDisetujui: scopedData.length,
      jumlahBarisMasterDataSaatIni: dataMasters.length,
      jumlahAbsensi: dataAttendance.length,
      jumlahRiwayat: dataHistory.length,
      jumlahBelumTerklasifikasi: dataUnclassified.length,
      jumlahDataDiLuarKonteks: outsideData.length,
      jumlahTransaksiKeuanganBernamaSama: sameNameFinance.length,
      jumlahKeuanganDalamKonteksDisetujui: scopedFinance.length,
      jumlahKeuanganTanpaKonteks: financeWithoutContext.length,
      jumlahKeuanganDiLuarKonteks: financeOutside.length,
      jumlahBarisMasterSantriBernamaSama: sameNameMaster.length,
      konteksPadaMasterSantri: masterContextKeys.sort(),
      jumlahFotoBernamaSama: sameNamePhotos.length,
      jumlahPencapaianBernamaSama: sameNameAchievements.length,
      studentIdsDitemukan: allIds
    },
    rencanaMasterData: rowsByContext,
    rencanaMasterSantri: {
      tindakan: sameNameMaster.length === 0 ? 'PERLU_DIBUAT' : (sameNameMaster.length === 1 ? 'PERIKSA_DAN_PAKAI_BARIS_YANG_ADA' : 'TERTAHAN_DUPLIKAT'),
      jumlahBarisSaatIni: sameNameMaster.length,
      studentIdYangSudahAda: candidateId
    },
    contohStrukturMasterDataPerKonteks: approvedContexts.map(function(context) {
      var key = context.unit.toLowerCase() + '|' + context.kelas.toLowerCase();
      var examples = dataRows.filter(function(row) {
        return contextKey(row) === key && isMasterDataRow(row);
      });
      var populatedCounts = Object.create(null);
      examples.forEach(function(row) {
        Object.keys(row).forEach(function(field) {
          if (field !== '__row' && clean(row[field])) {
            populatedCounts[field] = (populatedCounts[field] || 0) + 1;
          }
        });
      });
      return {
        konteks: context.unit + '|' + context.kelas,
        jumlahContohMaster: examples.length,
        kolomYangTerisiPadaContoh: Object.keys(populatedCounts).sort().map(function(field) {
          return { kolom: field, jumlahContohTerisi: populatedCounts[field] };
        })
      };
    }),
    peringatan: warnings,
    konflik: conflicts,
    statusPratinjau: conflicts.length ? 'TERTAHAN_PERLU_PEMERIKSAAN' : 'SIAP_DITINJAU',
    bisaLanjutKeRencanaPenerapanDenganPersetujuanTerpisah: conflicts.length === 0 &&
      scopedData.length > 0 && expectedContextsMissing.length === 0,
    offset: start,
    limit: pageSize,
    jumlahBarisDetail: page.length,
    totalBarisDetail: detailRows.length,
    nextOffset: nextOffset,
    data: page
  };
}

function jalankanAuditPratinjauProfilMuhammadArshaV58Halaman1() {
  var result = auditPratinjauProfilMuhammadArshaV58(0, 20);
  Logger.log(JSON.stringify(result));
  return result;
}

function jalankanAuditPratinjauProfilMuhammadArshaV58Halaman2() {
  var result = auditPratinjauProfilMuhammadArshaV58(20, 20);
  Logger.log(JSON.stringify(result));
  return result;
}

function jalankanAuditPratinjauProfilMuhammadArshaV58Halaman3() {
  var result = auditPratinjauProfilMuhammadArshaV58(40, 20);
  Logger.log(JSON.stringify(result));
  return result;
}




// ============================================================
// Pembuatan student_id bertahap dan selektif — V59
// - Anak satu konteks dapat diproses jika tidak ada konflik struktural.
// - Anak lintas konteks hanya diproses jika konteksnya sudah dikonfirmasi.
// - Baris anomali dilewati; tidak dihapus atau diperbaiki oleh fungsi ini.
// - Hanya membuat/mengisi student_id dan registry MasterSantri.
// - Tidak membuat baris master di Data, tidak mengubah transaksi lain,
//   FotoSantri, Pencapaian, Akun, guru_id, atau record_id.
// ============================================================

function identityKnownAnomalyRowsV59() {
  var key = 'muhammad arsha alvarendra';
  return {
    'Data|ID_1789707087164_407': {
      studentKey: key,
      reason: 'ABSENSI_GANDA_DISETUJUI_TIDAK_DIUBAH'
    },
    'Data|ID_1789707269617_8678': {
      studentKey: key,
      reason: 'ABSENSI_GANDA_DISETUJUI_TIDAK_DIUBAH'
    },
    'Data|ID_1790568880920_2365': {
      studentKey: key,
      reason: 'ABSENSI_GANDA_DISETUJUI_TIDAK_DIUBAH'
    },
    'Data|ID_1790568936145_4397': {
      studentKey: key,
      reason: 'ABSENSI_GANDA_DISETUJUI_TIDAK_DIUBAH'
    },
    'KeuanganSantri|ID_IUR_033': {
      studentKey: key,
      reason: 'DUGAAN_TRANSAKSI_GANDA_DITUNDA'
    },
    'KeuanganSantri|ID_1787457310880_125920': {
      studentKey: key,
      reason: 'DUGAAN_TRANSAKSI_GANDA_DITUNDA'
    },
    'KeuanganSantri|ID_IUR_046': {
      studentKey: key,
      reason: 'DUGAAN_TRANSAKSI_GANDA_DITUNDA'
    },
    'KeuanganSantri|ID_1787457310969_138108': {
      studentKey: key,
      reason: 'DUGAAN_TRANSAKSI_GANDA_DITUNDA'
    },
    'KeuanganSantri|ID_IUR_047': {
      studentKey: key,
      reason: 'DUGAAN_TRANSAKSI_GANDA_DITUNDA'
    },
    'KeuanganSantri|ID_1787457310973_139994': {
      studentKey: key,
      reason: 'DUGAAN_TRANSAKSI_GANDA_DITUNDA'
    }
  };
}

function identityBuildPembuatanIdSantriPlanV59(ss) {
  function clean(value) {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value.toISOString();
    return String(value).trim();
  }

  function nameKey(value) {
    return identityNormalizeStudentKeyV56(value, '', '');
  }

  function contextKey(unit, kelas) {
    var u = clean(unit).toLowerCase();
    var c = clean(kelas).toLowerCase();
    return u && c ? u + '|' + c : '';
  }

  // Nama lintas konteks otomatis disatukan bila ejaan, tanda baca, dan urutan
  // katanya sama pada setiap konteks; kapitalisasi dan spasi tepi diabaikan.
  // Tidak ada fuzzy matching atau penyamaan variasi ejaan/urutan kata.
  function exactNameEvidenceAcrossContexts(group, contexts) {
    var namesByContext = Object.create(null);
    function addName(context, value) {
      if (!context) return;
      var rawName = value === null || value === undefined ? '' : String(value).trim();
      if (!rawName) return;
      if (!namesByContext[context]) namesByContext[context] = Object.create(null);
      // Kapitalisasi bukan perbedaan identitas. Tanda baca, ejaan, dan urutan
      // kata tetap dipertahankan sehingga variasi nama tidak digabung otomatis.
      var comparisonKey = rawName.toLowerCase();
      if (!namesByContext[context][comparisonKey]) namesByContext[context][comparisonKey] = [];
      if (namesByContext[context][comparisonKey].indexOf(rawName) === -1) {
        namesByContext[context][comparisonKey].push(rawName);
      }
    }
    group.Data.concat(group.KeuanganSantri).forEach(function(row) {
      addName(contextKey(row.unit, row.kelas), row.child_name);
    });
    group.MasterSantri.forEach(function(row) {
      addName(contextKey(row.unit, row.kelas), row.nama);
    });
    var detail = contexts.map(function(context) {
      var byName = namesByContext[context] || Object.create(null);
      return {
        konteks: context,
        nama: Object.keys(byName).sort().map(function(key) {
          return byName[key].slice().sort()[0];
        }),
        namaPembanding: Object.keys(byName).sort()
      };
    });
    var isExactMatch = contexts.length > 1 &&
      detail.every(function(item) { return item.namaPembanding.length === 1; }) &&
      detail.every(function(item) { return item.namaPembanding[0] === detail[0].namaPembanding[0]; });
    var report = detail.map(function(item) {
      return { konteks: item.konteks, nama: item.nama };
    });
    return { cocokPersis: isExactMatch, namaPerKonteks: report };
  }

  function readSheet(sheetName) {
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet) return { name: sheetName, sheet: null, exists: false, headers: [], values: [], rows: [] };
    var values = sheet.getDataRange().getValues();
    if (!values || !values.length) values = [];
    var headers = values.length
      ? values[0].map(function(header) { return clean(header); })
      : [];
    var rows = values.length > 1 ? values.slice(1).map(function(valuesRow, index) {
      var row = { __row: index + 2 };
      headers.forEach(function(header, column) {
        if (header) row[header] = valuesRow[column];
      });
      return row;
    }) : [];
    return { name: sheetName, sheet: sheet, exists: true, headers: headers, values: values, rows: rows };
  }

  var sheets = {};
  ['Data', 'KeuanganSantri', 'MasterSantri', 'FotoSantri', 'Pencapaian'].forEach(function(name) {
    sheets[name] = readSheet(name);
  });

  var requiredHeaders = {
    Data: ['record_id', 'child_name', 'unit', 'kelas', 'type', 'attendance_type', 'attendance_status', 'student_id'],
    KeuanganSantri: ['record_id', 'child_name', 'unit', 'kelas', 'student_id'],
    MasterSantri: ['student_id', 'nama', 'unit', 'kelas', 'status', 'contexts_json', 'created_at', 'updated_at']
  };
  var blockers = [];
  Object.keys(requiredHeaders).forEach(function(sheetName) {
    var info = sheets[sheetName];
    if (!info.exists) {
      blockers.push({ sheet: sheetName, reason: 'SHEET_WAJIB_TIDAK_DITEMUKAN' });
      return;
    }
    requiredHeaders[sheetName].forEach(function(header) {
      if (info.headers.indexOf(header) === -1) {
        blockers.push({ sheet: sheetName, column: header, reason: 'KOLOM_WAJIB_TIDAK_DITEMUKAN' });
      }
    });
  });

  var groups = Object.create(null);
  function getGroup(name) {
    var displayName = clean(name);
    var key = nameKey(displayName);
    if (!key) return null;
    if (!groups[key]) {
      groups[key] = {
        key: key,
        name: displayName,
        nameVariants: [],
        Data: [],
        KeuanganSantri: [],
        MasterSantri: [],
        FotoSantri: [],
        Pencapaian: [],
        contexts: Object.create(null),
        masterContexts: Object.create(null),
        invalidMasterContexts: false
      };
    }
    var group = groups[key];
    if (group.nameVariants.indexOf(displayName) === -1) group.nameVariants.push(displayName);
    return group;
  }

  function addRows(sheetName, nameField) {
    var info = sheets[sheetName];
    info.rows.forEach(function(row) {
      var name = clean(row[nameField]);
      if (!name) return;
      var group = getGroup(name);
      if (!group) return;
      group[sheetName].push(row);
      if (sheetName === 'Data' || sheetName === 'KeuanganSantri') {
        var ctx = contextKey(row.unit, row.kelas);
        if (ctx && !group.contexts[ctx]) {
          group.contexts[ctx] = {
            key: ctx,
            unit: clean(row.unit),
            kelas: clean(row.kelas)
          };
        }
      }
    });
  }

  addRows('Data', 'child_name');
  addRows('KeuanganSantri', 'child_name');
  addRows('MasterSantri', 'nama');
  addRows('FotoSantri', 'child_name');
  addRows('Pencapaian', 'child_name');

  // MasterSantri is the identity registry. Its primary context and every
  // contexts_json entry must be valid and must not contradict the approved map.
  Object.keys(groups).forEach(function(key) {
    var group = groups[key];
    group.MasterSantri.forEach(function(row) {
      var primary = contextKey(row.unit, row.kelas);
      if (primary) {
        group.masterContexts[primary] = true;
        if (!group.contexts[primary]) {
          group.contexts[primary] = {
            key: primary,
            unit: clean(row.unit),
            kelas: clean(row.kelas)
          };
        }
      } else {
        group.invalidMasterContexts = true;
      }
      var raw = clean(row.contexts_json);
      if (!raw) return;
      try {
        var parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
          group.invalidMasterContexts = true;
          return;
        }
        parsed.forEach(function(value) {
          var parts = clean(value).split('|');
          if (parts.length < 2 || !parts[0] || !parts.slice(1).join('|')) {
            group.invalidMasterContexts = true;
            return;
          }
          var ctx = parts[0].toLowerCase() + '|' + parts.slice(1).join('|').toLowerCase();
          group.masterContexts[ctx] = true;
          if (!group.contexts[ctx]) {
            group.contexts[ctx] = {
              key: ctx,
              unit: parts[0],
              kelas: parts.slice(1).join('|')
            };
          }
        });
      } catch (error) {
        group.invalidMasterContexts = true;
      }
    });
  });

  // Build global student_id ownership. An ID already used for another normalized
  // name is never reused or propagated.
  var idOwners = Object.create(null);
  Object.keys(groups).forEach(function(key) {
    var group = groups[key];
    ['Data', 'KeuanganSantri', 'MasterSantri', 'FotoSantri', 'Pencapaian'].forEach(function(source) {
      var nameField = source === 'MasterSantri' ? 'nama' : 'child_name';
      group[source].forEach(function(row) {
        var id = clean(row.student_id);
        if (!id) return;
        if (!idOwners[id]) idOwners[id] = Object.create(null);
        idOwners[id][key] = true;
      });
    });
  });

  // Duplicate record_id values are anomalies. They are not modified.
  var duplicateRecordIds = Object.create(null);
  ['Data', 'KeuanganSantri'].forEach(function(source) {
    var counts = Object.create(null);
    sheets[source].rows.forEach(function(row) {
      var id = clean(row.record_id);
      if (!id) return;
      counts[id] = (counts[id] || 0) + 1;
    });
    Object.keys(counts).forEach(function(id) {
      if (counts[id] > 1) duplicateRecordIds[source + '|' + id] = true;
    });
  });

  var knownAnomalies = identityKnownAnomalyRowsV59();
  var eligible = [];
  var skippedGroups = [];
  var skippedRecords = [];
  var totalDataRowsToUpdate = 0;
  var totalFinanceRowsToUpdate = 0;
  var totalOutsideContextRows = 0;
  var totalExistingIds = 0;
  var totalNewIds = 0;

  function pushSkippedRecord(source, row, reason) {
    skippedRecords.push({
      sumber: source,
      baris: row.__row,
      record_id: clean(row.record_id),
      nama: clean(source === 'MasterSantri' ? row.nama : row.child_name),
      alasan: reason
    });
  }

  // Laporkan anomali yang sudah diketahui sebelum menilai kelayakan kelompok.
  // Dengan demikian baris ganda tetap terlihat sebagai dilewati walaupun
  // identitas induknya juga ditahan karena konteks lintas lembaga belum disetujui.
  Object.keys(groups).forEach(function(key) {
    var group = groups[key];
    ['Data', 'KeuanganSantri'].forEach(function(source) {
      group[source].forEach(function(row) {
        var recordId = clean(row.record_id);
        var anomalyKey = source + '|' + recordId;
        if (knownAnomalies[anomalyKey] && knownAnomalies[anomalyKey].studentKey === key) {
          pushSkippedRecord(source, row, knownAnomalies[anomalyKey].reason);
        } else if (recordId && duplicateRecordIds[anomalyKey]) {
          pushSkippedRecord(source, row, 'RECORD_ID_BERULANG');
        }
      });
    });
  });

  Object.keys(groups).sort().forEach(function(key) {
    var group = groups[key];
    if (!group.Data.length) {
      skippedGroups.push({ nama: group.name, konteks: Object.keys(group.contexts).sort(), alasan: 'TIDAK_ADA_RIWAYAT_DATA_SANTRI' });
      return;
    }

    var reason = '';
    if (group.MasterSantri.length > 1) {
      reason = 'LEBIH_DARI_SATU_BARIS_MASTER_SANTRI';
    } else if (group.invalidMasterContexts) {
      reason = 'KONTEKS_MASTER_SANTRI_TIDAK_VALID';
    }

    var confirmedMap = identityConfirmedContextsV58();
    var confirmedContexts = confirmedMap[key] || [];
    var observedContexts = Object.keys(group.contexts).sort();
    var exactNameEvidence = exactNameEvidenceAcrossContexts(group, observedContexts);
    var allowedContexts = [];

    if (!reason) {
      if (confirmedContexts.length) {
        allowedContexts = confirmedContexts.slice().map(function(ctx) { return String(ctx).toLowerCase(); });
        var missingApproved = allowedContexts.filter(function(ctx) {
          return !Object.prototype.hasOwnProperty.call(group.contexts, ctx);
        });
        if (missingApproved.length) {
          reason = 'KONTEKS_TERVERIFIKASI_TIDAK_LENGKAP';
        } else {
          var masterOutside = Object.keys(group.masterContexts).filter(function(ctx) {
            return allowedContexts.indexOf(ctx) === -1;
          });
          if (masterOutside.length) reason = 'MASTER_SANTRI_MEMUAT_KONTEKS_DI_LUAR_PERSETUJUAN';
        }
      } else if (observedContexts.length === 1) {
        allowedContexts = [observedContexts[0]];
      } else if (observedContexts.length > 1 && exactNameEvidence.cocokPersis) {
        // Aturan pemilik data: nama yang benar-benar sama persis di semua
        // konteks dianggap satu anak. Variasi nama tetap ditahan.
        allowedContexts = observedContexts.slice();
      } else if (!observedContexts.length) {
        reason = 'KONTEKS_UNIT_KELAS_TIDAK_DITEMUKAN';
      } else {
        reason = 'MULTI_KONTEKS_BELUM_DISETUJUI';
      }
    }

    if (reason) {
      var skippedItem = {
        nama: group.name,
        konteks: observedContexts,
        alasan: reason
      };
      if (reason === 'MULTI_KONTEKS_BELUM_DISETUJUI') {
        skippedItem.namaPerKonteks = exactNameEvidence.namaPerKonteks;
      }
      skippedGroups.push(skippedItem);
      return;
    }

    var allowedSet = Object.create(null);
    allowedContexts.forEach(function(ctx) { allowedSet[ctx] = true; });

    var dataMasterCounts = Object.create(null);
    group.Data.forEach(function(row) {
      var ctx = contextKey(row.unit, row.kelas);
      var isMaster = !clean(row.type) &&
        !clean(row.attendance_type) &&
        !clean(row.attendance_status) &&
        !!clean(row.unit) &&
        !!clean(row.kelas);
      if (isMaster && allowedSet[ctx]) dataMasterCounts[ctx] = (dataMasterCounts[ctx] || 0) + 1;
    });
    var duplicateMasterContexts = Object.keys(dataMasterCounts).filter(function(ctx) {
      return dataMasterCounts[ctx] > 1;
    });
    var duplicateMasterRowsSafe = duplicateMasterContexts.length > 0 &&
      duplicateMasterContexts.every(function(ctx) {
        var rows = group.Data.filter(function(row) {
          var isMaster = !clean(row.type) &&
            !clean(row.attendance_type) &&
            !clean(row.attendance_status) &&
            !!clean(row.unit) &&
            !!clean(row.kelas);
          return isMaster && contextKey(row.unit, row.kelas) === ctx;
        });
        var exactNames = [];
        var ids = [];
        rows.forEach(function(row) {
          var rawName = String(row.child_name === null || row.child_name === undefined ? '' : row.child_name).trim();
          var comparableName = rawName.toLowerCase();
          if (comparableName && exactNames.indexOf(comparableName) === -1) exactNames.push(comparableName);
          var id = clean(row.student_id);
          if (id && ids.indexOf(id) === -1) ids.push(id);
        });
        return rows.length > 1 && exactNames.length === 1 && ids.length <= 1;
      });
    var duplicateMasterRowsConfirmed = duplicateMasterContexts.length > 0 &&
      duplicateMasterContexts.every(function(ctx) {
        return confirmedContexts.indexOf(ctx) !== -1;
      }) &&
      (function() {
        var ids = [];
        group.Data.forEach(function(row) {
          var isMaster = !clean(row.type) &&
            !clean(row.attendance_type) &&
            !clean(row.attendance_status) &&
            !!clean(row.unit) &&
            !!clean(row.kelas);
          if (!isMaster || duplicateMasterContexts.indexOf(contextKey(row.unit, row.kelas)) === -1) return;
          var id = clean(row.student_id);
          if (id && ids.indexOf(id) === -1) ids.push(id);
        });
        return ids.length <= 1;
      })();

    if (duplicateMasterContexts.length &&
        !duplicateMasterRowsSafe &&
        !duplicateMasterRowsConfirmed) {
      skippedGroups.push({
        nama: group.name,
        konteks: observedContexts,
        alasan: 'BARIS_MASTER_DATA_BERULANG_DALAM_KONTEKS',
        konteksBermasalah: duplicateMasterContexts,
        namaPerKonteks: exactNameEvidence.namaPerKonteks
      });
      return;
    }

    var unscopedIds = group.Data.concat(group.KeuanganSantri).filter(function(row) {
      return !contextKey(row.unit, row.kelas) && !!clean(row.student_id);
    });
    if (unscopedIds.length) {
      skippedGroups.push({
        nama: group.name,
        konteks: observedContexts,
        alasan: 'STUDENT_ID_SUDAH_ADA_PADA_BARIS_TANPA_KONTEKS'
      });
      return;
    }

    var scopedIds = [];
    group.Data.concat(group.KeuanganSantri).forEach(function(row) {
      var ctx = contextKey(row.unit, row.kelas);
      if (allowedSet[ctx] && clean(row.student_id)) scopedIds.push(clean(row.student_id));
    });
    group.MasterSantri.forEach(function(row) {
      if (clean(row.student_id)) scopedIds.push(clean(row.student_id));
    });
    var uniqueIds = scopedIds.filter(function(id, index, arr) { return arr.indexOf(id) === index; });
    if (uniqueIds.length > 1) {
      skippedGroups.push({ nama: group.name, konteks: observedContexts, alasan: 'LEBIH_DARI_SATU_STUDENT_ID', studentIds: uniqueIds });
      return;
    }

    var existingId = uniqueIds.length === 1 ? uniqueIds[0] : '';
    if (existingId && idOwners[existingId]) {
      var otherOwners = Object.keys(idOwners[existingId]).filter(function(ownerKey) { return ownerKey !== key; });
      if (otherOwners.length) {
        skippedGroups.push({
          nama: group.name,
          konteks: observedContexts,
          alasan: 'STUDENT_ID_DIPAKAI_NAMA_LAIN',
          student_id: existingId
        });
        return;
      }
    }

    var mediaIds = group.FotoSantri.concat(group.Pencapaian).map(function(row) {
      return clean(row.student_id);
    }).filter(Boolean);
    if (mediaIds.length && (!existingId || mediaIds.some(function(id) { return id !== existingId; }))) {
      skippedGroups.push({
        nama: group.name,
        konteks: observedContexts,
        alasan: 'ID_MEDIA_TIDAK_DAPAT_DIVERIFIKASI_DENGAN_KONTEKS'
      });
      return;
    }

    var eligibleDataRows = [];
    var eligibleFinanceRows = [];
    var allowedRows = group.Data.concat(group.KeuanganSantri).filter(function(row) {
      return allowedSet[contextKey(row.unit, row.kelas)];
    });
    var hasAnySafeRow = false;

    group.Data.forEach(function(row) {
      var ctx = contextKey(row.unit, row.kelas);
      if (!allowedSet[ctx]) {
        totalOutsideContextRows++;
        pushSkippedRecord('Data', row, 'KONTEKS_DI_LUAR_PERSETUJUAN');
        return;
      }
      var recordId = clean(row.record_id);
      var knownKey = 'Data|' + recordId;
      if (!recordId) {
        pushSkippedRecord('Data', row, 'RECORD_ID_KOSONG');
        return;
      }
      if (knownAnomalies[knownKey] && knownAnomalies[knownKey].studentKey === key) return;
      if (duplicateRecordIds[knownKey]) return;
      eligibleDataRows.push(row.__row);
      hasAnySafeRow = true;
    });

    group.KeuanganSantri.forEach(function(row) {
      var ctx = contextKey(row.unit, row.kelas);
      if (!allowedSet[ctx]) {
        totalOutsideContextRows++;
        pushSkippedRecord('KeuanganSantri', row, 'KONTEKS_DI_LUAR_PERSETUJUAN');
        return;
      }
      var recordId = clean(row.record_id);
      var knownKey = 'KeuanganSantri|' + recordId;
      if (!recordId) {
        pushSkippedRecord('KeuanganSantri', row, 'RECORD_ID_KOSONG');
        return;
      }
      if (knownAnomalies[knownKey] && knownAnomalies[knownKey].studentKey === key) return;
      if (duplicateRecordIds[knownKey]) return;
      eligibleFinanceRows.push(row.__row);
      hasAnySafeRow = true;
    });

    if (!hasAnySafeRow) {
      skippedGroups.push({
        nama: group.name,
        konteks: allowedContexts,
        alasan: 'TIDAK_ADA_BARIS_AMAN_SETELAH_ANOMALI_DILEWATI'
      });
      return;
    }

    var existingMaster = group.MasterSantri.length ? group.MasterSantri[0] : null;
    var expectedContextsJson = JSON.stringify(allowedContexts);
    var masterContextsJsonToSet = false;
    if (existingMaster) {
      var rawContexts = clean(existingMaster.contexts_json);
      if (rawContexts) {
        var parsedContexts = JSON.parse(rawContexts).map(function(ctx) { return String(ctx).toLowerCase(); });
        var outsideExisting = parsedContexts.filter(function(ctx) { return allowedContexts.indexOf(ctx) === -1; });
        if (outsideExisting.length) {
          skippedGroups.push({
            nama: group.name,
            konteks: observedContexts,
            alasan: 'CONTEXTS_JSON_MASTER_DI_LUAR_PERSETUJUAN',
            konteksBermasalah: outsideExisting
          });
          return;
        }
        if (parsedContexts.length !== allowedContexts.length ||
            allowedContexts.some(function(ctx) { return parsedContexts.indexOf(ctx) === -1; })) {
          masterContextsJsonToSet = true;
        }
      } else if (allowedContexts.length > 1) {
        masterContextsJsonToSet = true;
      }
    }

    eligible.push({
      key: key,
      nama: group.name,
      konteks: allowedContexts,
      unit: group.contexts[allowedContexts[0]].unit,
      kelas: group.contexts[allowedContexts[0]].kelas,
      existingStudentId: existingId,
      masterAction: existingMaster ? 'PAKAI_MASTER_SANTRI_YANG_ADA' : 'BUAT_MASTER_SANTRI',
      masterRowNumber: existingMaster ? existingMaster.__row : 0,
      masterContextsJsonToSet: masterContextsJsonToSet,
      status: Object.keys(dataMasterCounts).length ? 'aktif' : 'arsip',
      dataRowNumbers: eligibleDataRows,
      financeRowNumbers: eligibleFinanceRows,
      dataRowsToUpdate: group.Data.filter(function(row) {
        return eligibleDataRows.indexOf(row.__row) !== -1 && !clean(row.student_id);
      }).length,
      financeRowsToUpdate: group.KeuanganSantri.filter(function(row) {
        return eligibleFinanceRows.indexOf(row.__row) !== -1 && !clean(row.student_id);
      }).length
    });
  });

  totalDataRowsToUpdate = eligible.reduce(function(total, item) {
    return total + item.dataRowsToUpdate;
  }, 0);
  totalFinanceRowsToUpdate = eligible.reduce(function(total, item) {
    return total + item.financeRowsToUpdate;
  }, 0);

  return {
    ok: blockers.length === 0,
    blockers: blockers,
    sheets: sheets,
    eligible: eligible,
    skippedGroups: skippedGroups,
    skippedRecords: skippedRecords,
    counts: {
      jumlahKelompokIdentitas: Object.keys(groups).length,
      jumlahAnakSiapDiberiId: eligible.length,
      jumlahKelompokDilewati: skippedGroups.length,
      jumlahBarisDataAkanDiisiId: totalDataRowsToUpdate,
      jumlahTransaksiKeuanganAkanDiisiId: totalFinanceRowsToUpdate,
      jumlahBarisDiLuarKonteksDilewati: totalOutsideContextRows,
      jumlahBarisAnomaliDilewati: skippedRecords.length,
      jumlahIdLamaDipakaiUlang: eligible.filter(function(item) { return !!item.existingStudentId; }).length,
      jumlahIdBaruAkanDibuat: eligible.filter(function(item) { return !item.existingStudentId; }).length,
      jumlahMasterSantriBaruAkanDibuat: eligible.filter(function(item) { return item.masterAction === 'BUAT_MASTER_SANTRI'; }).length,
      barisMasterDataBaruDibuat: 0,
      fotoPencapaianDanAkunDiubah: 0
    }
  };
}

/**
 * READ ONLY. Jalankan dahulu untuk melihat kandidat yang aman dan yang dilewati.
 * Default menampilkan semua kelompok; gunakan offset/limit bila log terlalu besar.
 */
function previewPembuatanIdSantriV59(offset, limit) {
  var start = Math.max(0, Math.floor(Number(offset) || 0));
  var pageSize = Math.min(100, Math.max(1, Math.floor(Number(limit) || 100)));
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var plan = identityBuildPembuatanIdSantriPlanV59(ss);
  var safePage = plan.eligible.slice(start, start + pageSize).map(function(item) {
    return {
      nama: item.nama,
      konteks: item.konteks,
      statusMasterSantri: item.masterAction,
      studentIdSaatIni: item.existingStudentId || '',
      barisDataAkanDiisiId: item.dataRowsToUpdate,
      transaksiKeuanganAkanDiisiId: item.financeRowsToUpdate
    };
  });
  var skippedPage = plan.skippedGroups.slice(start, start + pageSize);
  return {
    ok: plan.ok,
    mode: 'READ_ONLY_STUDENT_ID_CREATION_PREVIEW_V59',
    spreadsheetDiubah: false,
    idDibuatAtauDiubah: false,
    blockers: plan.blockers,
    counts: plan.counts,
    offset: start,
    limit: pageSize,
    jumlahKandidatAmanDitampilkan: safePage.length,
    jumlahKelompokDilewatiDitampilkan: skippedPage.length,
    kandidatAman: safePage,
    kelompokDilewati: skippedPage,
    contohBarisAnomaliDilewati: plan.skippedRecords.slice(0, 30),
    totalBarisAnomaliDilewati: plan.skippedRecords.length,
    catatan: [
      'Nama dengan ejaan, tanda baca, dan urutan kata sama diproses sebagai satu identitas meskipun kapitalisasi berbeda; variasi ejaan tetap ditahan untuk konfirmasi.',
      'Baris master berulang dipertahankan; hanya boleh berbagi ID bila namanya persis sama, ID-nya tidak bertentangan, atau konteksnya telah dikonfirmasi pengguna.',
      'Anomali record_id, transaksi/absensi yang sudah ditandai, dan baris tanpa konteks tidak diubah.',
      'Fungsi ini tidak membuat baris master di Data dan tidak menyentuh FotoSantri, Pencapaian, atau Akun.'
    ]
  };
}

function jalankanPratinjauPembuatanIdSantriV59() {
  var result = previewPembuatanIdSantriV59(0, 100);
  Logger.log(JSON.stringify(result));
  return result;
}

// Penerapan langsung sesuai persetujuan pengguna: hanya kelompok aman yang
// diisi ID-nya. Kelompok dengan nama mirip/konflik tetap dilewati dan dilaporkan.
function jalankanPenerapanPembuatanIdSantriV66() {
  var result = terapkanPembuatanIdSantriV59('SETUJUI_PEMBUATAN_ID_SANTRI_V59');
  Logger.log('PEMBUATAN_ID_SANTRI_V66: ' + JSON.stringify(result));
  return result;
}

/**
 * WRITE ACTION. Token wajib dimasukkan secara eksplisit:
 * SETUJUI_PEMBUATAN_ID_SANTRI_V59
 *
 * Aksi idempotent: memakai student_id yang sudah ada bila konsisten,
 * membuat ID baru hanya bagi kelompok yang lolos semua pemeriksaan.
 */
function terapkanPembuatanIdSantriV59(konfirmasi) {
  if (String(konfirmasi || '') !== 'SETUJUI_PEMBUATAN_ID_SANTRI_V59') {
    return {
      ok: false,
      error: 'KONFIRMASI_DIBUTUHKAN',
      message: 'Gunakan token SETUJUI_PEMBUATAN_ID_SANTRI_V59 setelah memeriksa pratinjau.'
    };
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return { ok: false, error: 'LOCK_TIDAK_DIDAPAT', message: 'Ada proses lain yang sedang berjalan.' };
  }

  try {
    var ss = SpreadsheetApp.openByUrl(SHEET_URL);
    var plan = identityBuildPembuatanIdSantriPlanV59(ss);
    if (!plan.ok) {
      return {
        ok: false,
        mode: 'STUDENT_ID_CREATION_BLOCKED_V59',
        spreadsheetDiubah: false,
        blockers: plan.blockers,
        counts: plan.counts
      };
    }

    var existingIds = Object.create(null);
    Object.keys(plan.sheets).forEach(function(source) {
      plan.sheets[source].rows.forEach(function(row) {
        var id = String(row.student_id || '').trim();
        if (id) existingIds[id] = true;
      });
    });

    function createUniqueStudentId() {
      var id = '';
      do {
        id = 'STU_' + Utilities.getUuid().replace(/-/g, '');
      } while (existingIds[id]);
      existingIds[id] = true;
      return id;
    }

    var idsByKey = Object.create(null);
    var masterInfo = plan.sheets.MasterSantri;
    var masterHeaders = masterInfo.headers;
    var masterIdIndex = masterHeaders.indexOf('student_id');
    var masterContextsIndex = masterHeaders.indexOf('contexts_json');
    var masterAppendValues = [];
    var masterIdValues = masterInfo.rows.map(function(row) { return [String(row.student_id || '').trim()]; });
    var masterContextsValues = masterInfo.rows.map(function(row) { return [String(row.contexts_json || '')]; });
    var updatedMasterExisting = 0;

    plan.eligible.forEach(function(item) {
      var id = item.existingStudentId || createUniqueStudentId();
      idsByKey[item.key] = id;
      if (item.masterAction === 'BUAT_MASTER_SANTRI') {
        var primaryParts = item.konteks[0].split('|');
        var newMaster = {
          student_id: id,
          nama: item.nama,
          unit: item.unit || primaryParts[0],
          kelas: item.kelas || primaryParts.slice(1).join('|'),
          status: item.status,
          contexts_json: JSON.stringify(item.konteks),
          created_at: new Date(),
          updated_at: new Date()
        };
        masterAppendValues.push(masterHeaders.map(function(header) {
          return newMaster[header] !== undefined ? newMaster[header] : '';
        }));
      } else {
        var masterIndex = item.masterRowNumber - 2;
        if (masterIndex < 0 || masterIndex >= masterIdValues.length) {
          throw new Error('Baris MasterSantri berubah sejak pratinjau untuk ' + item.nama);
        }
        var currentMasterId = masterIdValues[masterIndex][0];
        if (currentMasterId && currentMasterId !== id) {
          throw new Error('student_id MasterSantri berubah sejak pratinjau untuk ' + item.nama);
        }
        if (!currentMasterId) {
          masterIdValues[masterIndex][0] = id;
          updatedMasterExisting++;
        }
        if (item.masterContextsJsonToSet) {
          masterContextsValues[masterIndex][0] = JSON.stringify(item.konteks);
        }
      }
    });

    // First write: append missing MasterSantri registry rows. If a later column
    // write fails, a rerun reuses these IDs and safely fills remaining blanks.
    if (masterAppendValues.length) {
      masterInfo.sheet.getRange(
        masterInfo.sheet.getLastRow() + 1,
        1,
        masterAppendValues.length,
        masterHeaders.length
      ).setValues(masterAppendValues);
    }

    if (updatedMasterExisting) {
      masterInfo.sheet.getRange(2, masterIdIndex + 1, masterIdValues.length, 1).setValues(masterIdValues);
    }
    if (plan.eligible.some(function(item) { return item.masterContextsJsonToSet; })) {
      masterInfo.sheet.getRange(2, masterContextsIndex + 1, masterContextsValues.length, 1).setValues(masterContextsValues);
    }

    function fillApprovedRows(sheetName, rowProperty) {
      var info = plan.sheets[sheetName];
      var idIndex = info.headers.indexOf('student_id');
      var rows = info.values.slice(1).map(function(row) { return row.slice(); });
      var changed = 0;
      plan.eligible.forEach(function(item) {
        var id = idsByKey[item.key];
        item[rowProperty].forEach(function(rowNumber) {
          var index = rowNumber - 2;
          if (index < 0 || index >= rows.length) throw new Error('Baris ' + sheetName + ' berubah untuk ' + item.nama);
          var current = String(rows[index][idIndex] || '').trim();
          if (current && current !== id) throw new Error('Konflik student_id pada ' + sheetName + ' baris ' + rowNumber);
          if (!current) {
            rows[index][idIndex] = id;
            changed++;
          }
        });
      });
      if (changed) {
        var columnValues = rows.map(function(row) { return [row[idIndex]]; });
        info.sheet.getRange(2, idIndex + 1, columnValues.length, 1).setValues(columnValues);
      }
      return changed;
    }

    var updatedData = fillApprovedRows('Data', 'dataRowNumbers');
    var updatedFinance = fillApprovedRows('KeuanganSantri', 'financeRowNumbers');

    SpreadsheetApp.flush();
    return {
      ok: true,
      mode: 'APPLIED_SAFE_STUDENT_IDS_V59',
      spreadsheetDiubah: masterAppendValues.length > 0 || updatedMasterExisting > 0 || updatedData > 0 || updatedFinance > 0,
      createdStudentIds: plan.eligible.filter(function(item) { return !item.existingStudentId; }).length,
      reusedExistingStudentIds: plan.eligible.filter(function(item) { return !!item.existingStudentId; }).length,
      createdMasterSantriRows: masterAppendValues.length,
      updatedExistingMasterSantriIds: updatedMasterExisting,
      updatedDataStudentIds: updatedData,
      updatedFinanceStudentIds: updatedFinance,
      skippedGroups: plan.skippedGroups.length,
      kelompokPerluVerifikasi: plan.skippedGroups.map(function(item) {
        return {
          nama: item.nama,
          konteks: item.konteks || [],
          alasan: item.alasan,
          namaPerKonteks: item.namaPerKonteks || []
        };
      }),
      skippedAnomalyRows: plan.skippedRecords.length,
      dataMasterRowsCreated: 0,
      financeAmountsChanged: false,
      recordIdsChanged: false,
      photoAchievementAndAccountRowsChanged: 0,
      note: 'Hanya student_id kosong pada konteks aman yang diisi. Anomali, konteks belum terkonfirmasi, dan semua kolom selain student_id/contexts_json MasterSantri tetap dipertahankan.'
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * READ ONLY: laporan ringkas kelompok identitas yang ditahan pada V59.
 * Tidak menampilkan student_id dan tidak menulis ke Spreadsheet.
 * Jalankan jalankanLaporanKelompokDilewatiSantriV60() untuk melihat hasilnya.
 */
function laporanKelompokDilewatiSantriV60() {
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var plan = identityBuildPembuatanIdSantriPlanV59(ss);

  var explanations = {
    MULTI_KONTEKS_BELUM_DISETUJUI: 'Nama tercatat pada lebih dari satu unit/kelas, tetapi belum ada persetujuan bahwa seluruh konteks itu milik anak yang sama.',
    BARIS_MASTER_DATA_BERULANG_DALAM_KONTEKS: 'Ada lebih dari satu baris master santri pada sheet Data untuk konteks unit/kelas yang sama.',
    LEBIH_DARI_SATU_BARIS_MASTER_SANTRI: 'Terdapat lebih dari satu baris identitas pada MasterSantri untuk nama ini.',
    KONTEKS_MASTER_SANTRI_TIDAK_VALID: 'Data unit/kelas atau contexts_json pada MasterSantri tidak lengkap atau tidak valid.',
    KONTEKS_TERVERIFIKASI_TIDAK_LENGKAP: 'Konteks yang telah disetujui belum seluruhnya ditemukan pada data.',
    MASTER_SANTRI_MEMUAT_KONTEKS_DI_LUAR_PERSETUJUAN: 'MasterSantri mencantumkan konteks tambahan di luar konteks yang telah disetujui.',
    KONTEKS_UNIT_KELAS_TIDAK_DITEMUKAN: 'Unit dan kelas tidak dapat ditentukan dari data.',
    STUDENT_ID_SUDAH_ADA_PADA_BARIS_TANPA_KONTEKS: 'Sudah ada student_id pada baris yang tidak memiliki konteks unit/kelas.',
    LEBIH_DARI_SATU_STUDENT_ID: 'Nama yang sama memiliki lebih dari satu student_id.',
    STUDENT_ID_DIPAKAI_NAMA_LAIN: 'student_id yang ditemukan juga digunakan oleh nama santri lain.',
    ID_MEDIA_TIDAK_DAPAT_DIVERIFIKASI_DENGAN_KONTEKS: 'student_id pada FotoSantri atau Pencapaian belum dapat diverifikasi cocok dengan identitas ini.',
    TIDAK_ADA_BARIS_AMAN_SETELAH_ANOMALI_DILEWATI: 'Semua baris untuk kelompok ini tertahan setelah baris anomali dilewati.',
    TIDAK_ADA_RIWAYAT_DATA_SANTRI: 'Tidak ditemukan riwayat santri pada sheet Data.'
  };

  var reasonCounts = Object.create(null);
  var kelompok = plan.skippedGroups.map(function(item, index) {
    reasonCounts[item.alasan] = (reasonCounts[item.alasan] || 0) + 1;
    var result = {
      nomor: index + 1,
      nama: item.nama,
      konteks: item.konteks || [],
      alasan: item.alasan,
      keterangan: explanations[item.alasan] || 'Perlu ditinjau berdasarkan kode alasan dan data sumber.'
    };
    if (item.konteksBermasalah && item.konteksBermasalah.length) {
      result.konteksBermasalah = item.konteksBermasalah;
    }
    return result;
  });

  return {
    ok: plan.ok,
    mode: 'READ_ONLY_SKIPPED_STUDENT_IDENTITY_REPORT_V60',
    spreadsheetDiubah: false,
    blockers: plan.blockers,
    counts: {
      jumlahKelompokDilewati: kelompok.length,
      jumlahBarisAnomaliDilewati: plan.skippedRecords.length,
      jumlahKelompokIdentitas: plan.counts.jumlahKelompokIdentitas,
      jumlahAnakSudahMemilikiIdAman: plan.counts.jumlahAnakSiapDiberiId
    },
    ringkasanAlasan: reasonCounts,
    kelompokDilewati: kelompok,
    catatan: 'Laporan ini hanya membaca Spreadsheet. Tidak membuat/mengubah student_id, MasterSantri, Data, atau KeuanganSantri.'
  };
}

function jalankanLaporanKelompokDilewatiSantriV60() {
  var hasil = laporanKelompokDilewatiSantriV60();
  Logger.log('LAPORAN_KELOMPOK_DILEWATI_V60: ' + JSON.stringify(hasil));
  return hasil;
}

/**
 * READ ONLY V61:
 * Periksa baris master berulang di Data untuk Adiba, Arthiara, dan Septian.
 * Tidak mengubah atau menghapus baris apa pun.
 */
function auditDetailMasterDataBerulangV61() {
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var dataSheet = ss.getSheetByName('Data');
  var masterSheet = ss.getSheetByName('MasterSantri');
  if (!dataSheet || !masterSheet) {
    return {
      ok: false,
      mode: 'READ_ONLY_DUPLICATE_MASTER_DETAIL_V61',
      spreadsheetDiubah: false,
      blockers: ['SHEET_DATA_ATAU_MASTERSANTRI_TIDAK_DITEMUKAN']
    };
  }

  function clean(value) {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value.toISOString();
    return String(value).trim();
  }
  function getContext(row, headers) {
    var unit = clean(row[headers.indexOf('unit')]).toLowerCase();
    var kelas = clean(row[headers.indexOf('kelas')]).toLowerCase();
    return unit && kelas ? unit + '|' + kelas : '';
  }
  function isMasterRow(row, headers) {
    return !clean(row[headers.indexOf('type')]) &&
      !clean(row[headers.indexOf('attendance_type')]) &&
      !clean(row[headers.indexOf('attendance_status')]) &&
      !!clean(row[headers.indexOf('unit')]) &&
      !!clean(row[headers.indexOf('kelas')]);
  }
  function idKey(value) {
    return clean(value);
  }

  var dataValues = dataSheet.getDataRange().getValues();
  var masterValues = masterSheet.getDataRange().getValues();
  var dataHeaders = dataValues.length ? dataValues[0].map(clean) : [];
  var masterHeaders = masterValues.length ? masterValues[0].map(clean) : [];
  var requiredData = ['record_id', 'child_name', 'unit', 'kelas', 'type', 'attendance_type', 'attendance_status', 'student_id'];
  var requiredMaster = ['student_id', 'nama', 'unit', 'kelas', 'contexts_json'];
  var blockers = [];
  requiredData.forEach(function(key) {
    if (dataHeaders.indexOf(key) === -1) blockers.push('DATA_KOLOM_HILANG_' + key);
  });
  requiredMaster.forEach(function(key) {
    if (masterHeaders.indexOf(key) === -1) blockers.push('MASTERSANTRI_KOLOM_HILANG_' + key);
  });
  if (blockers.length) {
    return {
      ok: false,
      mode: 'READ_ONLY_DUPLICATE_MASTER_DETAIL_V61',
      spreadsheetDiubah: false,
      blockers: blockers
    };
  }

  var targets = [
    { nama: 'ADIBA SABRINA GHANIA', konteks: 'bimbel|calistung' },
    { nama: 'ARTHIARA NADEERA AURA RIZKY', konteks: 'tpq|c' },
    { nama: 'SEPTIAN SUGIHARTO', konteks: 'tpq|a' }
  ];

  var dataNameIndex = dataHeaders.indexOf('child_name');
  var dataIdIndex = dataHeaders.indexOf('student_id');
  var recordIndex = dataHeaders.indexOf('record_id');
  var typeIndex = dataHeaders.indexOf('type');
  var attTypeIndex = dataHeaders.indexOf('attendance_type');
  var attStatusIndex = dataHeaders.indexOf('attendance_status');
  var unitIndex = dataHeaders.indexOf('unit');
  var classIndex = dataHeaders.indexOf('kelas');
  var masterNameIndex = masterHeaders.indexOf('nama');
  var masterIdIndex = masterHeaders.indexOf('student_id');
  var registryUnitIndex = masterHeaders.indexOf('unit');
  var registryClassIndex = masterHeaders.indexOf('kelas');
  var registryContextsIndex = masterHeaders.indexOf('contexts_json');

  var identityKeyByName = Object.create(null);
  targets.forEach(function(target) {
    identityKeyByName[target.nama] = identityNormalizeStudentKeyV56(target.nama, '', '');
  });

  var reports = targets.map(function(target) {
    var targetKey = identityKeyByName[target.nama];
    var matchingData = [];
    var matchingMasters = [];
    for (var i = 1; i < dataValues.length; i++) {
      var row = dataValues[i];
      if (identityNormalizeStudentKeyV56(row[dataNameIndex], '', '') !== targetKey) continue;
      if (getContext(row, dataHeaders) !== target.konteks) continue;
      matchingData.push({ rowNumber: i + 1, values: row });
      if (isMasterRow(row, dataHeaders)) {
        matchingMasters.push({ rowNumber: i + 1, values: row });
      }
    }

    var registryRows = [];
    for (var j = 1; j < masterValues.length; j++) {
      var registryRow = masterValues[j];
      if (identityNormalizeStudentKeyV56(registryRow[masterNameIndex], '', '') !== targetKey) continue;
      registryRows.push({
        rowNumber: j + 1,
        studentIdTerisi: !!idKey(registryRow[masterIdIndex]),
        unit: clean(registryRow[registryUnitIndex]),
        kelas: clean(registryRow[registryClassIndex]),
        contextsJson: clean(registryRow[registryContextsIndex])
      });
    }

    var businessHeaders = dataHeaders.filter(function(header) {
      return header && ['record_id', 'student_id', 'created_at', 'updated_at', 'timestamp'].indexOf(header) === -1;
    });
    var businessSignatures = matchingMasters.map(function(item) {
      return JSON.stringify(businessHeaders.map(function(header) {
        return clean(item.values[dataHeaders.indexOf(header)]);
      }));
    });
    var idsInScope = [];
    matchingMasters.forEach(function(item) {
      var id = idKey(item.values[dataIdIndex]);
      if (id && idsInScope.indexOf(id) === -1) idsInScope.push(id);
    });
    registryRows.forEach(function(item) {
      // Only compare whether registry has an ID; the opaque ID itself is not printed.
      if (item.studentIdTerisi) idsInScope.push('REGISTRY_ID_PRESENT');
    });
    var masterDetails = matchingMasters.map(function(item) {
      var row = item.values;
      return {
        barisData: item.rowNumber,
        recordId: clean(row[recordIndex]),
        studentIdTerisi: !!idKey(row[dataIdIndex]),
        jenis: clean(row[typeIndex]),
        attendanceType: clean(row[attTypeIndex]),
        attendanceStatus: clean(row[attStatusIndex]),
        unit: clean(row[unitIndex]),
        kelas: clean(row[classIndex])
      };
    });
    var groupedRows = Object.create(null);
    matchingData.forEach(function(item) {
      var row = item.values;
      var label = isMasterRow(row, dataHeaders)
        ? 'MASTER'
        : [clean(row[typeIndex]), clean(row[attTypeIndex]), clean(row[attStatusIndex])].filter(Boolean).join('/') || 'LAINNYA';
      groupedRows[label] = (groupedRows[label] || 0) + 1;
    });

    return {
      nama: target.nama,
      konteks: target.konteks,
      totalBarisDataDalamKonteks: matchingData.length,
      jumlahBarisMasterData: matchingMasters.length,
      jumlahStudentIdUnikPadaBarisMaster: idsInScope.filter(function(value) { return value !== 'REGISTRY_ID_PRESENT'; }).length,
      masterDataPunyaIsiYangSamaSelainIdDanWaktu: businessSignatures.length > 1 &&
        businessSignatures.every(function(value) { return value === businessSignatures[0]; }),
      barisMaster: masterDetails,
      masterSantriRegistry: registryRows,
      ringkasanJenisBaris: groupedRows
    };
  });

  return {
    ok: true,
    mode: 'READ_ONLY_DUPLICATE_MASTER_DETAIL_V61',
    spreadsheetDiubah: false,
    jumlahKasusDiperiksa: reports.length,
    kasus: reports,
    catatan: 'Hanya membaca Data dan MasterSantri. Tidak menampilkan nilai student_id, tidak mengubah, menghapus, atau menggabungkan baris.'
  };
}

function jalankanAuditDetailMasterDataBerulangV61() {
  var hasil = auditDetailMasterDataBerulangV61();
  Logger.log('DETAIL_MASTER_DATA_BERULANG_V61: ' + JSON.stringify(hasil));
  return hasil;
}


/**
 * AUDIT DAFTAR ABSENSI SEMUA AKUN GURU — V64 (READ-ONLY)
 *
 * Menguji hasil filter backend lintas kelas untuk setiap akun Guru.
 * Audit menggunakan baris Data di memori; tidak memanggil getAllAppState()
 * karena jalur lama dapat mengisi record_id yang kosong.
 * Tidak menulis, mengubah, membuat, atau menghapus data Spreadsheet.
 */
function auditAksesDaftarAbsensiSemuaGuruV64() {
  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var accounts = identityReadRowsV56(ss, 'Akun') || [];
  var dataRows = identityReadRowsV56(ss, 'Data') || [];
  var probeSession = { role: 'guru', username: '__AUDIT_GURU_V64__' };
  var supportedAccess = securityTeacherAssignedClassesV55(probeSession);
  var contextKeys = Object.keys(supportedAccess).sort(function(a, b) {
    return a.localeCompare(b, 'id');
  });

  function isStudentMaster(row) {
    return !!row &&
      !String(row.type || '').trim() &&
      !String(row.attendance_type || '').trim() &&
      !String(row.attendance_status || '').trim() &&
      !!String(row.child_name || '').trim() &&
      !!String(row.unit || '').trim() &&
      !!String(row.kelas || '').trim();
  }

  function contextKey(row) {
    return String(row.unit || '').trim() + '|' + String(row.kelas || '').trim();
  }

  var expectedByContext = {};
  contextKeys.forEach(function(key) { expectedByContext[key] = 0; });
  dataRows.forEach(function(row) {
    if (!isStudentMaster(row)) return;
    var key = contextKey(row);
    if (Object.prototype.hasOwnProperty.call(expectedByContext, key)) {
      expectedByContext[key]++;
    }
  });

  var contextSummary = contextKeys.map(function(key) {
    return { konteks: key, jumlahMasterSantri: expectedByContext[key] || 0 };
  });

  var teacherAccounts = accounts.filter(function(row) {
    return String(row.Role || row.role || '').trim().toLowerCase() === 'guru';
  });

  var teacherReports = teacherAccounts.map(function(account) {
    var name = String(account.Nama_Terkait || account.nama_terkait || '').trim();
    var username = String(account.Username || account.username || '').trim();
    var guruId = String(account.guru_id || '').trim();
    var session = {
      role: 'guru',
      nama_terkait: name,
      username: username,
      guru_id: guruId
    };
    var allowed = securityTeacherAssignedClassesV55(session);
    var filtered = securityFilterTeacherDataV55({
      data: dataRows.map(function(row) { return Object.assign({}, row); }),
      fotoSantri: [],
      pencapaian: []
    }, session);

    var visibleByContext = {};
    (filtered.data || []).forEach(function(row) {
      if (!isStudentMaster(row)) return;
      var key = contextKey(row);
      visibleByContext[key] = (visibleByContext[key] || 0) + 1;
    });

    var contextsNotAllowed = contextKeys.filter(function(key) { return !allowed[key]; });
    var countMismatches = contextKeys.filter(function(key) {
      return (visibleByContext[key] || 0) !== (expectedByContext[key] || 0);
    });
    var hasIdentity = !!(name || username || guruId);
    var status = !hasIdentity
      ? 'IDENTITAS_AKUN_GURU_TIDAK_LENGKAP'
      : (contextsNotAllowed.length || countMismatches.length
        ? 'PERLU_PEMERIKSAAN_AKSES_LINTAS_KELAS'
        : 'SEMUA_KONTEKS_DIDUKUNG_TERBACA');

    return {
      namaGuru: name || username || '(nama akun kosong)',
      status: status,
      jumlahKonteksDiizinkan: Object.keys(allowed).length,
      jumlahKonteksDidukung: contextKeys.length,
      jumlahMasterSantriTerlihat: Object.keys(visibleByContext).reduce(function(total, key) {
        return total + visibleByContext[key];
      }, 0),
      konteksTidakDiizinkan: contextsNotAllowed,
      konteksDenganJumlahTidakSesuai: countMismatches
    };
  });

  var failedTeachers = teacherReports.filter(function(item) {
    return item.status !== 'SEMUA_KONTEKS_DIDUKUNG_TERBACA';
  });
  var summary = {
    ok: true,
    mode: 'READ_ONLY_TEACHER_ROSTER_ACCESS_AUDIT_V64',
    spreadsheetDiubah: false,
    jumlahAkunGuru: teacherAccounts.length,
    jumlahKonteksPembelajaranDidukung: contextKeys.length,
    jumlahBarisMasterSantriDibaca: contextSummary.reduce(function(total, item) {
      return total + item.jumlahMasterSantri;
    }, 0),
    jumlahAkunGuruLulus: teacherReports.length - failedTeachers.length,
    jumlahAkunGuruPerluPemeriksaan: failedTeachers.length,
    masterSantriPerKonteks: contextSummary,
    hasilPerAkunGuru: teacherReports,
    catatan: [
      'Audit menjalankan filter backend lintas kelas untuk setiap akun Guru, bukan membandingkan penugasan pribadi.',
      'Konteks dengan 0 master santri tetap ditampilkan agar kelas kosong dapat dibedakan dari kelas yang terfilter.',
      'Audit hanya membaca Spreadsheet dan memproses salinan data di memori.'
    ]
  };
  Logger.log('AUDIT_AKSES_ABSENSI_SEMUA_GURU_V64: ' + JSON.stringify(summary));
  return summary;
}
