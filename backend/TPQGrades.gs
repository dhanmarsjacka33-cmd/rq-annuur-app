/*
 * Nilai Akademik TPQ — RQ An-Nuur
 * Modul khusus TPQ; tidak mengubah sheet atau aturan nilai lembaga lain.
 */
var TPQ_GRADE_SUBJECTS_V1 = [
  { key: 'aqidah', group: 'Materi Dasar', label: 'Aqidah' },
  { key: 'fiqih', group: 'Materi Dasar', label: 'Fiqih' },
  { key: 'siroh', group: 'Materi Dasar', label: 'Siroh' },
  { key: 'doa_adab_harian', group: 'Materi Dasar', label: 'Doa & Adab Harian' },
  { key: 'bahasa_arab', group: 'Materi Dasar', label: 'Bahasa Arab' },
  { key: 'tahsinul_kitabah', group: 'Materi Dasar', label: 'Tahsinul Kitabah' },
  { key: 'tahsinul_quran', group: 'Materi Dasar', label: "Tahsinul Qur'an" },
  { key: 'tahsinul_ibadah', group: 'Materi Dasar', label: 'Tahsinul Ibadah' },
  { key: 'hafalan_doa_harian', group: 'Hafalan', label: 'Doa Harian' },
  { key: 'hafalan_al_quran', group: 'Hafalan', label: "Al-Qur'an" },
  { key: 'hafalan_hadits', group: 'Hafalan', label: 'Hadits' }
];

var TPQ_GRADE_HEADERS_V1 = [
  'record_id', 'student_id', 'child_name', 'unit', 'kelas',
  'semester', 'tahun_ajaran', 'subject_key', 'subject_name',
  'subject_group', 'nilai_angka', 'nilai_huruf',
  'created_at', 'updated_at', 'updated_by'
];

function tpqGradeLetterFromNumber_(value) {
  if (value === '' || value === null || value === undefined) return '';
  var score = Number(value);
  if (!isFinite(score) || score < 0 || score > 100) return '';
  return score >= 90 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : 'D';
}

function tpqGradeSubjectMap_() {
  var map = Object.create(null);
  TPQ_GRADE_SUBJECTS_V1.forEach(function(subject) { map[subject.key] = subject; });
  return map;
}

function tpqGradeValidatePeriod_(payload) {
  var kelas = String(payload.kelas || '').trim().toUpperCase();
  var semester = String(payload.semester || '').trim();
  var tahunAjaran = String(payload.tahun_ajaran || '').trim();
  if (['A', 'B', 'C'].indexOf(kelas) === -1) {
    return { ok: false, error: 'INVALID_CLASS', message: 'Kelas TPQ harus A, B, atau C.' };
  }
  if (['1', '2'].indexOf(semester) === -1) {
    return { ok: false, error: 'INVALID_SEMESTER', message: 'Semester harus 1 atau 2.' };
  }
  var yearMatch = tahunAjaran.match(/^(\d{4})\/(\d{4})$/);
  if (!yearMatch || Number(yearMatch[2]) !== Number(yearMatch[1]) + 1) {
    return { ok: false, error: 'INVALID_ACADEMIC_YEAR', message: 'Tahun ajaran harus berformat YYYY/YYYY, misalnya 2026/2027.' };
  }
  return { ok: true, kelas: kelas, semester: semester, tahun_ajaran: tahunAjaran };
}

function tpqGradeReadTable_(sheet) {
  if (!sheet || sheet.getLastRow() < 1 || sheet.getLastColumn() < 1) {
    return { headers: [], rows: [], headerMap: Object.create(null) };
  }
  var values = sheet.getDataRange().getValues();
  var headers = values[0].map(function(value) { return String(value || '').trim(); });
  var headerMap = Object.create(null);
  headers.forEach(function(header, index) { if (header) headerMap[header] = index; });
  var rows = values.slice(1).map(function(valuesRow, index) {
    var item = { __row: index + 2 };
    headers.forEach(function(header, column) { if (header) item[header] = valuesRow[column]; });
    return item;
  });
  return { headers: headers, rows: rows, headerMap: headerMap };
}

function tpqGradeGetGradeSheet_(ss, createIfMissing) {
  var sheet = ss.getSheetByName('Nilai_TPQ');
  if (!sheet && createIfMissing) {
    sheet = ss.insertSheet('Nilai_TPQ');
    sheet.getRange(1, 1, 1, TPQ_GRADE_HEADERS_V1.length).setValues([TPQ_GRADE_HEADERS_V1]);
    sheet.getRange(1, 1, 1, TPQ_GRADE_HEADERS_V1.length)
      .setFontWeight('bold')
      .setBackground('#1e3a5f')
      .setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }
  if (!sheet) return { sheet: null, table: { headers: [], rows: [], headerMap: Object.create(null) } };
  var table = tpqGradeReadTable_(sheet);
  var missing = TPQ_GRADE_HEADERS_V1.filter(function(header) {
    return table.headers.indexOf(header) === -1;
  });
  if (missing.length) {
    throw new Error('Struktur sheet Nilai_TPQ tidak lengkap. Kolom yang tidak ditemukan: ' + missing.join(', '));
  }
  return { sheet: sheet, table: table };
}

function tpqGradeMasterHasContext_(masterRow, kelas) {
  var target = 'tpq|' + String(kelas || '').trim().toLowerCase();
  var base = String(masterRow.unit || '').trim().toLowerCase() + '|' +
    String(masterRow.kelas || '').trim().toLowerCase();
  if (base === target) return true;
  var raw = String(masterRow.contexts_json || '').trim();
  if (!raw) return false;
  try {
    var contexts = JSON.parse(raw);
    if (!Array.isArray(contexts)) return false;
    return contexts.some(function(context) {
      return String(context || '').trim().toLowerCase() === target;
    });
  } catch (error) {
    return false;
  }
}

/*
 * Roster memakai student_id sebagai kunci. ID harus ditemukan tepat satu kali
 * pada MasterSantri dan konteks TPQ/kelas harus terdaftar. Tidak ada fuzzy match.
 */
function tpqGradeGetVerifiedRoster_(kelas, session) {
  var classValue = String(kelas || '').trim().toUpperCase();
  if (['A', 'B', 'C'].indexOf(classValue) === -1) {
    return { ok: false, error: 'INVALID_CLASS', message: 'Kelas TPQ tidak valid.' };
  }
  if (!session || ['guru', 'bendahara', 'wali'].indexOf(session.role) === -1) {
    return { ok: false, error: 'FORBIDDEN', message: 'Akun tidak memiliki izin melihat nilai TPQ.' };
  }
  if (session.role === 'guru') {
    var assigned = securityTeacherAssignedClassesV55(session);
    if (!assigned['TPQ|' + classValue]) {
      return { ok: false, error: 'FORBIDDEN_CLASS', message: 'Kelas TPQ tersebut tidak termasuk akses akun Guru.' };
    }
  }

  var ss = SpreadsheetApp.openByUrl(SHEET_URL);
  var dataSheet = ss.getSheetByName('Data');
  var masterSheet = ss.getSheetByName('MasterSantri');
  if (!dataSheet || !masterSheet) {
    return { ok: false, error: 'IDENTITY_SHEETS_MISSING', message: 'Sheet Data atau MasterSantri tidak ditemukan.' };
  }
  var dataTable = tpqGradeReadTable_(dataSheet);
  var masterTable = tpqGradeReadTable_(masterSheet);
  var dataRequired = ['child_name', 'unit', 'kelas', 'type', 'attendance_type', 'attendance_status', 'student_id'];
  var masterRequired = ['student_id', 'nama'];
  if (dataRequired.some(function(header) { return dataTable.headers.indexOf(header) === -1; }) ||
      masterRequired.some(function(header) { return masterTable.headers.indexOf(header) === -1; })) {
    return { ok: false, error: 'IDENTITY_SCHEMA_INVALID', message: 'Kolom identitas santri pada Data/MasterSantri belum lengkap.' };
  }

  var masterById = Object.create(null);
  masterTable.rows.forEach(function(row) {
    var id = String(row.student_id || '').trim();
    if (!id) return;
    if (!masterById[id]) masterById[id] = [];
    masterById[id].push(row);
  });

  var studentsById = Object.create(null);
  var excludedWithoutStudentId = 0;
  var excludedUnverifiedIdentity = 0;
  dataTable.rows.forEach(function(row) {
    var name = String(row.child_name || '').trim();
    var unit = String(row.unit || '').trim().toUpperCase();
    var rowClass = String(row.kelas || '').trim().toUpperCase();
    var type = String(row.type || '').trim();
    var attendanceType = String(row.attendance_type || '').trim();
    var attendanceStatus = String(row.attendance_status || '').trim();
    var isMaster = !type && !attendanceType && !attendanceStatus && !!name && !!unit && !!rowClass;
    if (!isMaster || unit !== 'TPQ' || rowClass !== classValue) return;

    var studentId = String(row.student_id || '').trim();
    if (!studentId) {
      excludedWithoutStudentId++;
      return;
    }
    var matchedMasters = masterById[studentId] || [];
    if (matchedMasters.length !== 1 || !String(matchedMasters[0].nama || '').trim() ||
        !tpqGradeMasterHasContext_(matchedMasters[0], classValue)) {
      excludedUnverifiedIdentity++;
      return;
    }

    if (!studentsById[studentId]) {
      studentsById[studentId] = {
        student_id: studentId,
        nama: String(matchedMasters[0].nama || '').trim(),
        kelas: classValue
      };
    }
  });

  var students = Object.keys(studentsById).map(function(id) { return studentsById[id]; });
  students.sort(function(a, b) { return a.nama.localeCompare(b.nama, 'id'); });
  return {
    ok: true,
    students: students,
    excludedWithoutStudentId: excludedWithoutStudentId,
    excludedUnverifiedIdentity: excludedUnverifiedIdentity
  };
}

function getTpqGradesV1(payload, session) {
  payload = payload || {};
  if (!session || ['guru', 'bendahara', 'wali'].indexOf(session.role) === -1) {
    return { success: false, error: 'FORBIDDEN', message: 'Akun tidak memiliki izin melihat nilai TPQ.' };
  }
  var period = tpqGradeValidatePeriod_(payload);
  if (!period.ok) return { success: false, error: period.error, message: period.message };
  var roster = tpqGradeGetVerifiedRoster_(period.kelas, session);
  if (!roster.ok) return { success: false, error: roster.error, message: roster.message };

  var students = roster.students;
  if (session.role === 'wali') {
    var linkedIds = String(session.student_ids || '').split(',').map(function(id) { return id.trim(); }).filter(Boolean);
    if (!linkedIds.length) {
      return { success: false, error: 'STUDENT_LINK_REQUIRED', message: 'Akun Wali belum memiliki tautan student_id anak untuk melihat rapor TPQ.' };
    }
    var allowedIds = Object.create(null);
    linkedIds.forEach(function(id) { allowedIds[id] = true; });
    students = students.filter(function(student) { return !!allowedIds[student.student_id]; });
  }

  var requestedStudentId = String(payload.student_id || '').trim();
  if (requestedStudentId) {
    students = students.filter(function(student) { return student.student_id === requestedStudentId; });
    if (!students.length) {
      return { success: false, error: 'STUDENT_NOT_AVAILABLE', message: 'Santri tidak ditemukan pada kelas TPQ tersebut atau tidak termasuk akses akun.' };
    }
  }

  var sheetInfo = tpqGradeGetGradeSheet_(SpreadsheetApp.openByUrl(SHEET_URL), false);
  var subjectMap = tpqGradeSubjectMap_();
  var gradesByStudent = Object.create(null);
  students.forEach(function(student) { gradesByStudent[student.student_id] = Object.create(null); });
  if (sheetInfo.sheet) {
    var duplicateKeys = [];
    sheetInfo.table.rows.forEach(function(row) {
      var studentId = String(row.student_id || '').trim();
      if (!gradesByStudent[studentId]) return;
      if (String(row.unit || '').trim().toUpperCase() !== 'TPQ' ||
          String(row.kelas || '').trim().toUpperCase() !== period.kelas ||
          String(row.semester || '').trim() !== period.semester ||
          String(row.tahun_ajaran || '').trim() !== period.tahun_ajaran) return;
      var key = String(row.subject_key || '').trim();
      if (!subjectMap[key]) return;
      if (gradesByStudent[studentId][key]) {
        duplicateKeys.push({ student_id: studentId, subject_key: key });
        return;
      }
      var letter = tpqGradeLetterFromNumber_(row.nilai_angka);
      gradesByStudent[studentId][key] = {
        nilai_angka: Number(row.nilai_angka),
        nilai_huruf: letter
      };
    });
    if (duplicateKeys.length) {
      return {
        success: false,
        error: 'DUPLICATE_GRADE_ROWS',
        message: 'Ditemukan nilai ganda pada periode ini. Minta Bendahara memeriksa sheet Nilai_TPQ sebelum mengedit.',
        duplicates: duplicateKeys
      };
    }
  }

  students = students.map(function(student) {
    return Object.assign({}, student, { nilai: gradesByStudent[student.student_id] || {} });
  });
  return {
    success: true,
    unit: 'TPQ',
    kelas: period.kelas,
    semester: period.semester,
    tahun_ajaran: period.tahun_ajaran,
    subjects: TPQ_GRADE_SUBJECTS_V1,
    students: students,
    excludedWithoutStudentId: roster.excludedWithoutStudentId,
    excludedUnverifiedIdentity: roster.excludedUnverifiedIdentity
  };
}

function saveTpqGradesV1(payload, session) {
  payload = payload || {};
  if (!session || ['guru', 'bendahara'].indexOf(session.role) === -1) {
    return { success: false, error: 'FORBIDDEN', message: 'Hanya Guru dan Bendahara yang dapat menginput nilai TPQ.' };
  }
  var period = tpqGradeValidatePeriod_(payload);
  if (!period.ok) return { success: false, error: period.error, message: period.message };
  var studentId = String(payload.student_id || '').trim();
  if (!studentId) return { success: false, error: 'STUDENT_ID_REQUIRED', message: 'student_id santri wajib ada.' };

  var scores = payload.scores || {};
  if (!scores || typeof scores !== 'object' || Array.isArray(scores)) {
    return { success: false, error: 'INVALID_SCORES', message: 'Format nilai tidak valid.' };
  }
  var subjects = tpqGradeSubjectMap_();
  var prepared = [];
  Object.keys(scores).forEach(function(key) {
    if (!Object.prototype.hasOwnProperty.call(subjects, key)) {
      throw new Error('Mata pelajaran tidak dikenal: ' + key);
    }
    var raw = scores[key];
    if (raw === '' || raw === null || raw === undefined) return;
    var score = Number(raw);
    var letter = tpqGradeLetterFromNumber_(score);
    if (letter === '') throw new Error('Nilai ' + subjects[key].label + ' harus berupa angka 0–100.');
    prepared.push({ subject: subjects[key], score: score, letter: letter });
  });
  if (!prepared.length) {
    return { success: false, error: 'NO_VALUES', message: 'Isi minimal satu nilai sebelum menyimpan.' };
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var roster = tpqGradeGetVerifiedRoster_(period.kelas, session);
    if (!roster.ok) return { success: false, error: roster.error, message: roster.message };
    var student = roster.students.find(function(item) { return item.student_id === studentId; });
    if (!student) {
      return { success: false, error: 'STUDENT_NOT_AVAILABLE', message: 'Santri tidak terdaftar pada kelas TPQ tersebut dengan student_id yang valid.' };
    }

    var ss = SpreadsheetApp.openByUrl(SHEET_URL);
    var sheetInfo = tpqGradeGetGradeSheet_(ss, true);
    var sheet = sheetInfo.sheet;
    var table = tpqGradeReadTable_(sheet);
    var rowPlans = [];
    prepared.forEach(function(item) {
      var matches = table.rows.filter(function(row) {
        return String(row.student_id || '').trim() === studentId &&
          String(row.unit || '').trim().toUpperCase() === 'TPQ' &&
          String(row.kelas || '').trim().toUpperCase() === period.kelas &&
          String(row.semester || '').trim() === period.semester &&
          String(row.tahun_ajaran || '').trim() === period.tahun_ajaran &&
          String(row.subject_key || '').trim() === item.subject.key;
      });
      if (matches.length > 1) {
        throw new Error('Ditemukan lebih dari satu nilai untuk ' + item.subject.label + '. Periksa sheet Nilai_TPQ sebelum menyimpan.');
      }
      rowPlans.push({ item: item, existing: matches.length ? matches[0] : null });
    });

    var now = new Date().toISOString();
    rowPlans.forEach(function(plan) {
      var item = plan.item;
      var current = plan.existing;
      var record = {
        record_id: current ? current.record_id : 'TPQG_' + Utilities.getUuid().replace(/-/g, ''),
        student_id: student.student_id,
        child_name: student.nama,
        unit: 'TPQ',
        kelas: period.kelas,
        semester: period.semester,
        tahun_ajaran: period.tahun_ajaran,
        subject_key: item.subject.key,
        subject_name: item.subject.label,
        subject_group: item.subject.group,
        nilai_angka: item.score,
        nilai_huruf: item.letter,
        created_at: current ? current.created_at : now,
        updated_at: now,
        updated_by: session.username || ''
      };
      var values = table.headers.map(function(header) {
        if (Object.prototype.hasOwnProperty.call(record, header)) return record[header];
        return current && current[header] !== undefined ? current[header] : '';
      });
      if (current) {
        sheet.getRange(current.__row, 1, 1, values.length).setValues([values]);
      } else {
        sheet.appendRow(values);
      }
    });
    SpreadsheetApp.flush();
    return {
      success: true,
      message: 'Nilai TPQ berhasil disimpan.',
      student_id: student.student_id,
      nama: student.nama,
      kelas: period.kelas,
      semester: period.semester,
      tahun_ajaran: period.tahun_ajaran,
      saved: rowPlans.length,
      konversi: rowPlans.map(function(plan) {
        return {
          mapel: plan.item.subject.label,
          nilai_angka: plan.item.score,
          nilai_huruf: plan.item.letter
        };
      })
    };
  } finally {
    lock.releaseLock();
  }
}
