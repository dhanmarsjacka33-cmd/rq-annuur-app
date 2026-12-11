const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const source = fs.readFileSync(path.join(__dirname, '../backend/SecurityLayerV55.gs'), 'utf8');
const integratedSource = fs.readFileSync(path.join(__dirname, '../backend/Code.gs'), 'utf8');
const appSource = fs.readFileSync(path.join(__dirname, '../docs/app.js'), 'utf8');
const htmlSource = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');


function createIntegratedContext() {
  const properties = { SHEET_URL: 'https://example.invalid/spreadsheet' };
  const context = {
    PropertiesService: {
      getScriptProperties() {
        return {
          getProperty(key) { return properties[key] || null; },
          setProperty(key, value) { properties[key] = value; },
          deleteProperty(key) { delete properties[key]; }
        };
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(integratedSource, context);
  return context;
}

test('Code.gs produksi hanya menerima tiga role resmi', () => {
  const context = createIntegratedContext();
  assert.deepEqual(Array.from(context.SECURITY_ALLOWED_ROLES_V55), ['bendahara', 'guru', 'wali']);
  assert.equal(context.securityNormalizeRoleV55('Bendahara'), 'bendahara');
  assert.equal(context.securityNormalizeRoleV55('GURU'), 'guru');
  assert.equal(context.securityNormalizeRoleV55('Wali'), 'wali');
  assert.equal(context.securityNormalizeRoleV55('admin'), '');
  assert.equal(context.securityNormalizeRoleV55('administrator'), '');
});

test('baris master santri lama tetap dikirim agar nama tidak hilang dari daftar absensi', () => {
  const context = createIntegratedContext();
  const oldDate = new Date('2025-01-15T00:00:00Z');
  const recentDate = new Date();
  const headers = ['child_name','unit','kelas','guru','type','date','record_id'];
  const rows = [
    headers,
    ['Arthiara Nadeera','TPQ','C','','',oldDate,'MASTER-ARTHIARA'],
    ['Riwayat Lama','TPQ','C','','Setoran Hafalan',oldDate,'OLD-TRANSACTION'],
    ['Murid Baru','TPQ','C','','',recentDate,'MASTER-NEW']
  ];
  const dataSheet = {
    getDataRange() { return { getValues() { return rows; } }; }
  };
  context.SpreadsheetApp = {
    openByUrl() {
      return { getSheetByName(name) { return name === 'Data' ? dataSheet : null; } };
    }
  };
  const state = context.getAllAppState({ role: 'guru', fetchAll: false });
  const names = Array.from(state.data, row => row.child_name);
  assert.ok(names.includes('Arthiara Nadeera'));
  assert.ok(names.includes('Murid Baru'));
  assert.ok(!names.includes('Riwayat Lama'));
});


test('semua guru dapat melihat daftar santri lintas kelas untuk tugas pengganti', () => {
  const context = createIntegratedContext();
  const headers = ['type','child_name','unit','kelas','guru','guru_id','student_id','attendance_type','attendance_status','record_id'];
  const rows = [
    headers,
    ['', '', 'TPQ', 'C', 'Ustadz Dhanmars', 'GURU-1', '', '', '', 'MASTER-GURU-C'],
    ['', 'Arthiara Nadeera Aura Rizky', 'TPQ', 'C', 'Ustadz Lain', 'GURU-2', 'STU-ARTHIARA', '', '', 'MASTER-ARTHIARA'],
    ['', 'Murid Kelas Lain', 'TPQ', 'B', 'Ustadz Lain', 'GURU-2', '', '', '', 'MASTER-KELAS-B'],
    ['Absensi', 'Arthiara Nadeera Aura Rizky', 'TPQ', 'C', '', '', 'STU-ARTHIARA', 'murid', 'Hadir', 'ABS-ARTHIARA']
  ];
  const dataSheet = {
    getLastRow() { return rows.length; },
    getDataRange() { return { getValues() { return rows; } }; }
  };
  context.SpreadsheetApp = {
    openByUrl() {
      return { getSheetByName(name) { return name === 'Data' ? dataSheet : null; } };
    }
  };
  const state = {
    data: [
      { type: '', child_name: '', unit: 'TPQ', kelas: 'C', guru: 'Ustadz Dhanmars', guru_id: 'GURU-1' },
      { type: '', child_name: 'Arthiara Nadeera Aura Rizky', unit: 'TPQ', kelas: 'C', guru: 'Ustadz Lain', guru_id: 'GURU-2', student_id: 'STU-ARTHIARA' },
      { type: '', child_name: 'Murid Kelas Lain', unit: 'TPQ', kelas: 'B', guru: 'Ustadz Lain', guru_id: 'GURU-2' },
      { type: 'Absensi', child_name: 'Arthiara Nadeera Aura Rizky', unit: 'TPQ', kelas: 'C', attendance_type: 'murid', attendance_status: 'Hadir' }
    ]
  };
  const filtered = context.securityFilterTeacherDataV55(state, {
    role: 'guru', nama_terkait: 'Ustadz Dhanmars', guru_id: 'GURU-1'
  });
  assert.ok(filtered.data.some(row => row.child_name === 'Arthiara Nadeera Aura Rizky' && row.type === ''));
  assert.ok(filtered.data.some(row => row.type === 'Absensi' && row.child_name === 'Arthiara Nadeera Aura Rizky'));
  assert.ok(filtered.data.some(row => row.child_name === 'Murid Kelas Lain'));
});

test('baris master santri yang sama pada konteks sama ditolak, tetapi konteks berbeda tetap boleh', () => {
  const context = createIntegratedContext();
  const headers = ['child_name','unit','kelas','type','attendance_type','attendance_status'];
  const rows = [
    headers,
    ['Arthiara Nadeera Aura Rizky', 'TPQ', 'C', '', '', ''],
    ['Arthiara Nadeera Aura Rizky', 'TPQ', 'C', 'Absensi', 'murid', 'Hadir']
  ];
  const sheet = { getDataRange() { return { getValues() { return rows; } }; } };
  assert.equal(context.isDuplicateStudentMasterRecordV62(sheet, {
    child_name: '  ARTHIARA   NADEERA AURA RIZKY ', unit: 'tpq', kelas: 'c',
    type: '', attendance_type: '', attendance_status: ''
  }), true);
  assert.equal(context.isDuplicateStudentMasterRecordV62(sheet, {
    child_name: 'Arthiara Nadeera Aura Rizky', unit: 'TPQ', kelas: 'B',
    type: '', attendance_type: '', attendance_status: ''
  }), false);
  assert.equal(context.isDuplicateStudentMasterRecordV62(sheet, {
    child_name: 'Arthiara Nadeera Aura Rizky', unit: 'TPQ', kelas: 'C',
    type: 'Absensi', attendance_type: 'murid', attendance_status: 'Hadir'
  }), false);
});

test('layar absensi menyediakan muat ulang daftar tanpa sinkronisasi keuangan tambahan', () => {
  assert.equal(htmlSource.includes('id="absen-refresh-list"'), true);
  assert.match(appSource, /window\.appSdk\.init\(handler, false, \{ skipFinanceSync: true \}\)/);
  assert.match(appSource, /findExistingStudentMasterInContextV62\(n, u, k\)/);
});

test('hak administrasi melekat pada Bendahara, bukan role terpisah', () => {
  const context = createIntegratedContext();
  assert.equal(context.securityAllowedSheetsV55('saveSheetData', 'BukuKas', 'bendahara'), true);
  assert.equal(context.securityAllowedSheetsV55('saveSheetData', 'BukuKas', 'guru'), false);
  assert.equal(context.securityAllowedSheetsV55('saveSheetData', 'Data', 'guru'), true);
  assert.equal(context.securityAllowedSheetsV55('saveSheetData', 'Data', 'wali'), false);
  assert.equal(context.securityAllowedSheetsV55('saveSheetData', 'BukuKas', 'admin'), false);
});

test('frontend tidak memakai admin sebagai role terpisah dan menampilkan label peran', () => {
  assert.equal(appSource.includes("roles: ['admin'"), false);
  assert.equal(appSource.includes("role === 'admin'"), false);
  assert.equal(htmlSource.includes('data-roles="guru,admin'), false);
  assert.equal(htmlSource.includes('data-roles="wali,guru,admin'), false);
  assert.match(appSource, /BENDAHARA · ADMIN/);
  assert.equal(htmlSource.includes('id="user-role-badge"'), true);
});

test('penyempurnaan UI mendukung area sentuh, safe area, dan reduced motion', () => {
  assert.equal(htmlSource.includes('.role-badge'), true);
  assert.equal(htmlSource.includes('min-height:46px'), true);
  assert.equal(htmlSource.includes('env(safe-area-inset-bottom)'), true);
  assert.equal(htmlSource.includes('prefers-reduced-motion'), true);
});

test('request dispatcher derives sessions from server-side account data', () => {
  assert.match(source, /function secureHandleRequestV55/);
  assert.match(source, /securityValidateSessionV55\(payload\.token\)/);
  assert.match(source, /securityAccountByUsernameV55\(saved\.username\)/);
});

test('akun dan sesi membawa guru_id serta student_ids dari server', () => {
  assert.match(source, /guru_id: headers\.guru_id === undefined/);
  assert.match(source, /student_ids: headers\.student_ids === undefined/);
  assert.match(source, /guru_id: account\.guru_id \|\| ''/);
  assert.match(source, /student_ids: account\.student_ids \|\| ''/);
  const session = source.slice(source.indexOf('function securityValidateSessionV55'), source.indexOf('function securityLoginV55'));
  assert.match(session, /guru_id: account\.guru_id \|\| ''/);
  assert.match(session, /student_ids: account\.student_ids \|\| ''/);
  assert.match(source, /student_ids: role === 'wali' \? linkedStudentIds\.join\(','\) : ''/);
  assert.match(source, /guru_id: role === 'guru' \? String\(session\.guru_id \|\| ''\) : ''/);
  assert.match(source, /kalenderPayload\.guru_id = session\.guru_id \|\| ''/);
});

test('fallback nama guru menyatukan gelar Sifa yang sudah dikonfirmasi saja', () => {
  const { context } = createSecurityContext();
  assert.equal(
    context.securityNormalizeTeacherIdentityV56('Sifa Fauziah, S.Pd.I.'),
    context.securityNormalizeTeacherIdentityV56('Sifa Fauziah, S.Ag.')
  );
  assert.equal(
    context.securityNormalizeTeacherIdentityV56('Ustadzah Sifa Fauziah Dwi Dara, S.kim'),
    context.securityNormalizeTeacherIdentityV56('Ustadzah Sifa Fauziah Dwi Dara, S.si')
  );
  assert.notEqual(
    context.securityNormalizeTeacherIdentityV56('Dewi, S.Pd.'),
    context.securityNormalizeTeacherIdentityV56('Dewi, S.Ag.')
  );
});

test('otorisasi guru dan santri mengutamakan ID stabil dengan fallback data lama', () => {
  assert.match(source, /function securityTeacherIdentityMatchesV56/);
  assert.match(source, /if \(accountId && recordId\) return accountId === recordId/);
  assert.match(source, /function securityStudentIdentityMatchesV56/);
  assert.match(source, /if \(targetId && savedId\) return targetId === savedId/);
  assert.match(source, /securityTeacherIdentityMatchesV56\(saved\.guru_id, saved\.guru, session\)/);
});

test('role and sheet authorization is enforced in the backend', () => {
  assert.match(source, /function securityAllowedSheetsV55/);
  assert.match(source, /securityAllowedSheetsV55\(action, sheetName, session\.role\)/);
  assert.match(source, /securityRequireRoleV55\(session, \['bendahara'\]\)/);
});

test('password migration and session expiry are implemented', () => {
  assert.match(source, /V55PBKDF2/);
  assert.match(source, /SECURITY_PBKDF2_ITERATIONS_V55 = 10000/);
  assert.match(source, /securityHashPasswordV55\(password\)/);
  assert.match(source, /Date\.now\(\) - Number\(saved\.created\) > ttlMs/);
});

test('security layer does not embed default credentials or example personal data', () => {
  assert.doesNotMatch(source, /123456/);
  assert.doesNotMatch(source, /08123456789/);
  assert.doesNotMatch(source, /Alesha Mehrunisa Wasifa/);
});

test('Wali data is filtered to linked children and read-only', () => {
  assert.match(source, /state\.data = \(state\.data \|\| \[\]\)\.filter/);
  assert.match(source, /state\.keuSantri = \(state\.keuSantri \|\| \[\]\)\.filter/);
  assert.match(source, /state\.fotoSantri = \(state\.fotoSantri \|\| \[\]\)\.filter/);
  assert.match(source, /state\.pencapaian = \(state\.pencapaian \|\| \[\]\)\.filter/);
});

test('Guru dapat menggantikan tugas lintas kelas tetapi tetap dibatasi pada data pembelajaran', () => {
  assert.match(source, /function securityTeacherOwnsStudentRecordV55/);
  assert.match(source, /function securityTeacherAssignedClassesV55/);
  assert.match(source, /function securityFilterTeacherDataV55/);
  assert.match(source, /securityTeacherOwnsStudentRecordV55\(record, session\)/);
  assert.match(source, /securityTeacherOwnsStudentRecordV55\(prepared, session\)/);
  assert.match(source, /securityFilterTeacherDataV55\(result, session\)/);
});

test('semua akun Guru mendapat akses lintas kelas yang didukung, bukan hanya kelas pada master guru', () => {
  const context = createIntegratedContext();
  const session = { role: 'guru', username: 'sinta', nama_terkait: 'Sinta', guru_id: 'GURU-SINTA' };
  const access = context.securityTeacherAssignedClassesV55(session);
  assert.equal(access['TPQ|C'], true);
  assert.equal(access['PAUDQU|A'], true);
  assert.equal(access['TKQ|B'], true);
  assert.equal(access['Bimbel|Calistung'], true);
  assert.equal(context.securityTeacherOwnsClassV55({ unit: 'TPQ', kelas: 'C' }, session), true);
  assert.equal(context.securityTeacherOwnsClassV55({ unit: 'TPQ', kelas: 'Z' }, session), false);
});

test('endpoint mutasi umum tidak bisa digunakan untuk menulis absensi guru', () => {
  assert.match(source, /sheetName === 'AbsensiGuru'/);
  assert.match(source, /batchSheet === 'AbsensiGuru'/);
  assert.match(source, /updateSheet === 'AbsensiGuru'/);
});

test('Guru menerima foto dan pencapaian santri lintas kelas yang dapat digantikan', () => {
  assert.match(source, /allowedStudents\[securityNormalizeNameV55\(row\.child_name\)\]/);
  assert.match(source, /state\.fotoSantri = \(state\.fotoSantri \|\| \[\]\)\.filter/);
  assert.match(source, /state\.pencapaian = \(state\.pencapaian \|\| \[\]\)\.filter/);
});

test('Guru tidak dapat melewati validasi duplikat dengan force_override', () => {
  assert.match(source, /delete absenPayload\.record\.force_override/);
  assert.match(source, /delete updateAbsenPayload\.record\.force_override/);
});

test('tarif absensi Guru dihitung ulang di server, bukan dipercaya dari browser', () => {
  assert.match(source, /function securityTeacherSanitizeAttendanceRatesV55/);
  assert.match(source, /'Wali PAUDQU': 30000/);
  assert.match(source, /'Pendamping PAUDQU': 20000/);
  assert.match(source, /'Bimbel': 10000/);
  assert.match(source, /securityTeacherSanitizeAttendanceRatesV55\(absenPayload\.record, session\)/);
  assert.match(source, /securityTeacherSanitizeAttendanceRatesV55\(updateAbsenPayload\.record, session\)/);
  assert.match(source, /Jumlah murid Bimbel harus 1 sampai 50/);
  assert.match(source, /Maksimal dua posisi utama per sesi/);
});

test('Wali tidak memiliki endpoint tulis log aktivitas', () => {
  assert.match(source, /case 'logAktivitas':[\s\S]*?securityRequireRoleV55\(session, \['bendahara', 'guru'\]\)/);
});


function createSecurityContext() {
  const properties = {};
  const Utilities = {
    getUuid() { return '12345678-1234-1234-1234-123456789abc'; },
    newBlob(value) {
      return { getBytes() { return Array.from(Buffer.from(String(value), 'utf8'), b => b > 127 ? b - 256 : b); } };
    },
    computeHmacSha256Signature(value, key) {
      const toBuffer = input => typeof input === 'string'
        ? Buffer.from(input, 'utf8')
        : Buffer.from(input.map(b => b & 255));
      const valueBytes = toBuffer(value);
      const keyBytes = toBuffer(key);
      return Array.from(crypto.createHmac('sha256', keyBytes).update(valueBytes).digest(), b => b > 127 ? b - 256 : b);
    }
  };
  const context = {
    Utilities,
    PropertiesService: {
      getScriptProperties() {
        return {
          getProperty(key) { return properties[key] || null; },
          setProperty(key, value) { properties[key] = value; }
        };
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return { context, properties };
}

test('PBKDF2-HMAC-SHA256 matches the standard Node.js PBKDF2 output', () => {
  const { context } = createSecurityContext();
  context.securityPasswordPepperV55 = () => 'TEST_PEPPER';
  const actual = context.securityPasswordDigestV55('correct horse', '00112233445566778899aabbccddeeff', 10000);
  const expected = crypto.pbkdf2Sync(
    Buffer.from('correct horse|TEST_PEPPER'),
    Buffer.from('00112233445566778899aabbccddeeff'),
    10000,
    32,
    'sha256'
  ).toString('hex');
  assert.equal(actual, expected);
});

test('password hash baru diverifikasi dan password salah ditolak', () => {
  const { context } = createSecurityContext();
  context.securityPasswordPepperV55 = () => 'TEST_PEPPER';
  const stored = context.securityHashPasswordV55('secret-123');
  assert.match(stored, /^V55PBKDF2\$10000\$/);
  assert.equal(context.securityVerifyPasswordV55(stored, 'secret-123').valid, true);
  assert.equal(context.securityVerifyPasswordV55(stored, 'salah').valid, false);
  assert.equal(context.securityVerifyPasswordV55(stored, 'secret-123').needsUpgrade, false);
});

test('password plaintext dan hash HMAC sementara ditingkatkan setelah login sukses', () => {
  const { context } = createSecurityContext();
  context.securityPasswordPepperV55 = () => 'TEST_PEPPER';
  const legacyDigest = context.securityLegacyPasswordDigestV55('plain-123', 'old-salt');
  const legacyHmac = 'V55$old-salt$' + legacyDigest;
  assert.equal(context.securityVerifyPasswordV55(legacyHmac, 'plain-123').needsUpgrade, true);
  assert.equal(context.securityVerifyPasswordV55('plain-123', 'plain-123').needsUpgrade, true);
  assert.equal(context.securityVerifyPasswordV55('', '').valid, false);
});

test('posisi utama Guru boleh lintas kelas selama unit dan kelas didukung aplikasi', () => {
  assert.match(source, /function teacherAssignedToUnit\(unit, kelas\)/);
  assert.match(source, /Kelas .*tidak termasuk konteks pembelajaran yang didukung/);
  assert.match(source, /Guru tidak ditugaskan pada unit Bimbel/);
});

test('catatan pengganti harus merujuk akun Guru yang valid dan bukan diri sendiri', () => {
  assert.match(source, /function teacherExists\(name\)/);
  assert.match(source, /Guru yang digantikan tidak ditemukan pada daftar akun Guru/);
  assert.match(source, /Guru tidak dapat mencatat dirinya sendiri sebagai guru yang digantikan/);
  assert.match(source, /validateReplacementTarget\('pengganti_untuk', replacementRole1\)/);
  assert.match(source, /validateReplacementTarget\('pengganti_2_untuk', replacementRole2\)/);
});


test('audit daftar absensi semua akun Guru mengikuti akses lintas kelas terbaru dan bersifat read-only', () => {
  assert.match(integratedSource, /function auditAksesDaftarAbsensiSemuaGuruV64\(\)/);
  const start = integratedSource.indexOf('function auditAksesDaftarAbsensiSemuaGuruV64()');
  const end = integratedSource.indexOf('\nfunction ', start + 10);
  const body = integratedSource.slice(start, end > -1 ? end : undefined);
  assert.match(body, /securityTeacherAssignedClassesV55/);
  assert.match(body, /securityFilterTeacherDataV55/);
  assert.match(body, /READ_ONLY_TEACHER_ROSTER_ACCESS_AUDIT_V64/);
  assert.doesNotMatch(body, /appendRow|setValue\(|setValues\(|insertSheet|deleteRow|deleteSheet|getAllAppState/);
});

test('tombol muat ulang absensi menunjukkan jumlah siswa yang benar-benar termuat', () => {
  assert.match(appSource, /return m\.length;/);
  assert.match(appSource, /0 siswa ditemukan untuk/);
  assert.match(appSource, /Daftar terbaru: ' \+ jumlah \+ ' siswa/);
});


test('batch Poin does not read seluruh sheet Data; server-confirmed ID tetap dikembalikan', () => {
  const context = createIntegratedContext();
  const headers = [
    'child_name','unit','kelas','guru','type','jilid_number','page_from','surah_number',
    'ayat_count','fluency_stars','date','status','juz','tilawah_surah','tilawah_ayat',
    'attendance_type','attendance_status','subject','points','points_note','points_rule_name',
    'points_rule_active','latitude','longitude','status_geofence','record_id','student_id','guru_id'
  ];
  const written = [];
  let fullDataReads = 0;
  const sheet = {
    getLastColumn() { return headers.length; },
    getLastRow() { return 1 + written.length; },
    getRange(row, col, numRows, numCols) {
      return {
        getValues() { return [headers.slice(col - 1, col - 1 + numCols)]; },
        setValues(values) { written.push(...values); }
      };
    },
    getDataRange() {
      fullDataReads++;
      throw new Error('Batch Poin tidak boleh membaca seluruh sheet Data.');
    }
  };
  context.SpreadsheetApp = {
    openByUrl() { return { getSheetByName(name) { return name === 'Data' ? sheet : null; } }; }
  };
  context.validateRecord = () => [];
  const result = context.saveBatchData('Data', [{
    child_name: 'Alya', unit: 'TPQ', kelas: 'A', type: 'Poin',
    date: '2026-12-11T10:00:00+07:00', points: 5,
    student_id: 'STU-ALYA', record_id: ''
  }]);
  assert.equal(result.sukses, true);
  assert.equal(result.saved, 1);
  assert.equal(result.results[0].student_id, 'STU-ALYA');
  assert.equal(result.results[0].record_id, written[0][headers.indexOf('record_id')]);
  assert.equal(fullDataReads, 0);
  assert.equal(written.length, 1);
});

test('batch Absensi tetap membaca data dan menolak absen ganda dengan status tersimpan', () => {
  const context = createIntegratedContext();
  const headers = [
    'child_name','unit','kelas','guru','type','jilid_number','page_from','surah_number',
    'ayat_count','fluency_stars','date','status','juz','tilawah_surah','tilawah_ayat',
    'attendance_type','attendance_status','subject','points','points_note','points_rule_name',
    'points_rule_active','latitude','longitude','status_geofence','record_id','student_id','guru_id'
  ];
  const existing = headers.map(header => ({
    child_name: 'Alya',
    unit: 'TPQ',
    kelas: 'A',
    type: 'Absensi',
    date: '2026-12-11T07:00:00+07:00',
    attendance_status: 'Hadir',
    record_id: 'ABS-OLD',
    student_id: 'STU-ALYA'
  })[header] || '');
  let fullDataReads = 0;
  let writes = 0;
  const sheet = {
    getLastColumn() { return headers.length; },
    getLastRow() { return 2; },
    getRange(row, col, numRows, numCols) {
      return {
        getValues() { return [headers.slice(col - 1, col - 1 + numCols)]; },
        setValues() { writes++; }
      };
    },
    getDataRange() {
      fullDataReads++;
      return { getValues() { return [headers, existing]; } };
    }
  };
  context.SpreadsheetApp = {
    openByUrl() { return { getSheetByName(name) { return name === 'Data' ? sheet : null; } }; }
  };
  context.validateRecord = () => [];
  const result = context.saveBatchData('Data', [{
    child_name: 'Alya', unit: 'TPQ', kelas: 'A', type: 'Absensi',
    date: '2026-12-11T08:00:00+07:00', attendance_status: 'Hadir',
    student_id: 'STU-ALYA'
  }]);
  assert.equal(result.sukses, true);
  assert.equal(result.saved, 0);
  assert.equal(result.results[0].error, 'DUPLIKAT_ABSENSI');
  assert.match(result.results[0].message, /status: Hadir/);
  assert.equal(fullDataReads, 1);
  assert.equal(writes, 0);
});

test('penyimpanan umum hanya menyiapkan sheet tujuan, bukan menginisialisasi seluruh workbook', () => {
  const context = createIntegratedContext();
  const headers = [
    'child_name','unit','kelas','guru','type','jilid_number','page_from','surah_number',
    'ayat_count','fluency_stars','date','status','juz','tilawah_surah','tilawah_ayat',
    'attendance_type','attendance_status','subject','points','points_note','points_rule_name',
    'points_rule_active','latitude','longitude','status_geofence','record_id','student_id','guru_id'
  ];
  let appended = null;
  const sheet = {
    getLastColumn() { return headers.length; },
    getRange(row, col, numRows, numCols) {
      return {
        getValues() { return [headers.slice(col - 1, col - 1 + numCols)]; }
      };
    },
    appendRow(row) { appended = row; }
  };
  context.checkAndInitSheets = () => { throw new Error('Inisialisasi workbook penuh tidak boleh dipanggil dari penyimpanan.'); };
  context.SpreadsheetApp = {
    openByUrl() { return { getSheetByName(name) { return name === 'Data' ? sheet : null; } }; }
  };
  context.validateRecord = () => [];
  const savedId = context.saveSheetData('Data', {
    child_name: 'Alya', unit: 'TPQ', kelas: 'A', type: 'Setoran Hafalan',
    date: '2026-12-11T10:00:00+07:00', student_id: 'STU-ALYA'
  });
  assert.ok(String(savedId).startsWith('ID_'));
  assert.ok(appended);
  assert.equal(appended[headers.indexOf('student_id')], 'STU-ALYA');
});

test('lookup identitas hanya membaca MasterGuru bila record tidak memerlukan lookup santri', () => {
  const context = createIntegratedContext();
  const readSheets = [];
  context.identityReadRowsV56 = function(ss, sheetName) {
    readSheets.push(sheetName);
    return [];
  };
  context.identityBuildLookupMapsV56({}, { students: false, teachers: true });
  assert.deepEqual(readSheets, ['MasterGuru']);
});
