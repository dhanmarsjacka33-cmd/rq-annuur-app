const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../backend/SecurityLayerV55.gs'), 'utf8');

test('request dispatcher derives sessions from server-side account data', () => {
  assert.match(source, /function secureHandleRequestV55/);
  assert.match(source, /securityValidateSessionV55\(payload\.token\)/);
  assert.match(source, /securityAccountByUsernameV55\(saved\.username\)/);
});

test('role and sheet authorization is enforced in the backend', () => {
  assert.match(source, /function securityAllowedSheetsV55/);
  assert.match(source, /securityAllowedSheetsV55\(action, sheetName, session\.role\)/);
  assert.match(source, /securityRequireRoleV55\(session, \['admin', 'bendahara'\]\)/);
});

test('password migration and session expiry are implemented', () => {
  assert.match(source, /V55\$/);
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

test('Guru dibatasi pada kelas tugas dan santri dalam kelas tersebut', () => {
  assert.match(source, /function securityTeacherOwnsStudentRecordV55/);
  assert.match(source, /function securityTeacherAssignedClassesV55/);
  assert.match(source, /function securityFilterTeacherDataV55/);
  assert.match(source, /securityTeacherOwnsStudentRecordV55\(record, session\)/);
  assert.match(source, /securityTeacherOwnsStudentRecordV55\(prepared, session\)/);
  assert.match(source, /securityFilterTeacherDataV55\(result, session\)/);
});

test('endpoint mutasi umum tidak bisa digunakan untuk menulis absensi guru', () => {
  assert.match(source, /sheetName === 'AbsensiGuru'/);
  assert.match(source, /batchSheet === 'AbsensiGuru'/);
  assert.match(source, /updateSheet === 'AbsensiGuru'/);
});

test('Guru hanya menerima foto dan pencapaian santri dari kelas tugasnya', () => {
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
  assert.match(source, /securityTeacherSanitizeAttendanceRatesV55\(absenPayload\.record\)/);
  assert.match(source, /securityTeacherSanitizeAttendanceRatesV55\(updateAbsenPayload\.record\)/);
  assert.match(source, /Jumlah murid Bimbel harus 1 sampai 50/);
});

test('Wali tidak memiliki endpoint tulis log aktivitas', () => {
  assert.match(source, /case 'logAktivitas':[\s\S]*?securityRequireRoleV55\(session, \['admin', 'bendahara', 'guru'\]\)/);
});
