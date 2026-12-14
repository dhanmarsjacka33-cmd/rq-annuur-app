const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const backend = fs.readFileSync(path.join(__dirname, '../backend/Code.gs'), 'utf8');
const frontend = fs.readFileSync(path.join(__dirname, '../docs/app.js'), 'utf8');

function section(source, start, end) {
  const i = source.indexOf(start);
  assert.notEqual(i, -1, 'Missing section: ' + start);
  const j = end ? source.indexOf(end, i + start.length) : source.length;
  assert.notEqual(j, -1, 'Missing end section: ' + end);
  return source.slice(i, j);
}

test('tanggal Date Google Sheets dinormalisasi memakai zona waktu spreadsheet', () => {
  assert.match(backend, /function normalizeAbsensiDateV55/);
  assert.match(backend, /Utilities\.formatDate\(value, timeZone \|\| 'Asia\/Jakarta', 'yyyy-MM-dd'\)/);
  assert.match(backend, /raw\.match\(\/\^\(\\d\{4\}-\\d\{2\}-\\d\{2\}\)\/\)/);
  assert.match(backend, /var local = raw\.match/);
});

test('rekap gaji memakai normalisasi tanggal dan nama guru yang konsisten', () => {
  const rekap = section(backend, 'function getRekapGaji(payload)', 'function getAllAppState(payload)');
  assert.match(rekap, /normalizeAbsensiDateV55\(rows\[i\]\[iD\], timeZone\)/);
  assert.match(rekap, /normalizeTeacherIdentityV55\(rows\[i\]\[iG\]\) !== normalizeTeacherIdentityV55\(gF\)/);
  assert.doesNotMatch(rekap, /rows\[i\]\[iD\]\.toString\(\)\.split\('T'\)/);
});

test('kalender backend memakai normalisasi tanggal dan nama guru', () => {
  const calendar = section(backend, 'function getKalenderGuru(payload)', 'function getRekapGaji(payload)');
  assert.match(calendar, /normalizeAbsensiDateV55\(rows\[i\]\[iD\], timeZone\)/);
  assert.match(calendar, /normalizeTeacherIdentityV55\(rows\[i\]\[iG\]\) !== normalizeTeacherIdentityV55\(gF\)/);
});

test('data AbsensiGuru mengirim tanggal lokal Sheet ke frontend', () => {
  const reader = section(backend, 'function fetchSimple(sheetName)', '  const res = {};');
  assert.match(reader, /sheetName === 'AbsensiGuru' && h\[j\] === 'date'/);
  assert.match(reader, /Utilities\.formatDate\(v, ss\.getSpreadsheetTimeZone\(\) \|\| 'Asia\/Jakarta', 'yyyy-MM-dd'\)/);
});

test('dropdown kalender menggabungkan guru aktif dan guru pada riwayat absensi', () => {
  assert.match(frontend, /function getUniqueAbsensiGurus\(\)/);
  const roster = section(frontend, 'function getUniqueAbsensiGurus()', 'function attendanceDateKey');
  assert.match(roster, /records\.map/);
  assert.match(roster, /concat\(recordsAbsensiGuru\.map/);
  const calendar = section(frontend, 'function initKalenderGuru()', 'function renderKalenderGuru()');
  assert.match(calendar, /const guruList = getUniqueAbsensiGurus\(\)/);
});

test('detail kalender memfilter guru dengan guru_id saat ID tersedia', () => {
  const detail = section(frontend, 'window.showKalenderDetail = function(dateStr)', 'window.closeKalenderDetail');
  assert.match(detail, /const guruIdFilter = String\(kalenderState\.guruId \|\| ''\)\.trim\(\)/);
  assert.match(detail, /if \(guruIdFilter && rowGuruId\) return rowGuruId === guruIdFilter/);
});

test('status sesi mengakui absensi berdasarkan guru_id dan nama ternormalisasi', () => {
  const key = section(frontend, 'function attendanceTeacherKey(value)', 'function attendanceTeacherLabel(value)');
  const matcher = section(frontend, 'function isActiveTeacherAttendance(record, user)', 'function renderGuruSesiStatus()');
  const matches = new Function(key + '\n' + matcher + '\nreturn isActiveTeacherAttendance;')();
  assert.equal(matches({ guru_id: 'G-001', guru: 'Nama Berbeda' }, { guru_id: 'G-001', nama_terkait: 'Guru A' }), true);
  assert.equal(matches({ guru_id: 'G-002', guru: 'Guru A' }, { guru_id: 'G-001', nama_terkait: 'Guru A' }), false);
  assert.equal(matches({ guru: 'Ustadzah Sifa Fauziah Dwi Dara, S.Si' }, { nama_terkait: 'Sifa Fauziah, S.Kim' }), true);
  assert.equal(matches({}, { username: 'akun-guru' }), false);

  const status = section(frontend, 'function renderGuruSesiStatus()', 'function renderGuruRekapMinggu()');
  assert.match(status, /isActiveTeacherAttendance\(a, activeUser\)/);
  assert.match(status, /attendanceDateKey\(a\.date\) === today/);
});

test('penggajian tetap menyediakan nama dari riwayat absensi, termasuk guru nonaktif', () => {
  assert.match(frontend, /function getUniqueAbsensiGurus\(\)/);
  assert.match(frontend, /concat\(recordsAbsensiGuru\.map/);
  assert.match(frontend, /const salaryList = getUniqueAbsensiGurus\(\)/);
  assert.match(frontend, /const guruList = getUniqueActiveGurus\(\)/);
});

test('nama guru selain alias Sifa tetap mempertahankan gelar akademik', () => {
  const key = section(frontend, 'function attendanceTeacherKey(value)', 'function getUniqueAbsensiGurus()');
  assert.match(key, /if \(sifaBase === 'sifa fauziah' \|\| sifaBase === 'sifa fauziah dwi dara'\)/);
  assert.match(key, /return normalized/);
});

test('Sifa Fauziah Dwi Dara dengan gelar S.Kim dan S.Si diperlakukan sebagai satu orang', () => {
  const key = section(frontend, 'function attendanceTeacherKey(value)', 'function getUniqueAbsensiGurus()');
  assert.match(key, /sifaBase === 'sifa fauziah dwi dara'/);
  assert.match(key, /return normalized/);
  assert.match(frontend, /function attendanceTeacherLabel\(value\)/);
  assert.match(frontend, /attendanceTeacherKey\(raw\) === 'sifa fauziah'/);
  assert.match(backend, /function normalizeTeacherIdentityV55\(value\)/);
  const calendar = section(backend, 'function getKalenderGuru(payload)', 'function getRekapGaji(payload)');
  const payroll = section(backend, 'function getRekapGaji(payload)', 'function getAllAppState(payload)');
  assert.match(calendar, /normalizeTeacherIdentityV55\(rows\[i\]\[iG\]\) !== normalizeTeacherIdentityV55\(gF\)/);
  assert.match(payroll, /normalizeTeacherIdentityV55\(rows\[i\]\[iG\]\) !== normalizeTeacherIdentityV55\(gF\)/);
});

test('kalender dan penggajian memakai guru_id bila tersedia', () => {
  assert.match(frontend, /function getUniqueActiveGuruOptions\(\)/);
  assert.match(frontend, /data-guru-id=/);
  assert.match(frontend, /kalenderState\.guruId/);
  assert.match(frontend, /getRekapGaji\(\{ guru: t, guru_id: guruId/);
  assert.match(backend, /const filterGuruId = String\(payload\.guru_id \|\| ''\)/);
  assert.match(backend, /const gId = String\(payload\.guru_id \|\| ''\)/);
});

test('detail kalender menggunakan kunci nama, guru_id, dan tanggal yang dinormalisasi', () => {
  const detail = section(frontend, 'window.showKalenderDetail = function(dateStr)', 'window.closeKalenderDetail');
  assert.match(detail, /if \(attendanceDateKey\(a\.date\) !== dateStr\) return false/);
  assert.match(detail, /if \(guruIdFilter && rowGuruId\) return rowGuruId === guruIdFilter/);
  assert.match(detail, /attendanceTeacherKey\(a\.guru\) === attendanceTeacherKey\(guruFilter\)/);
});

test('kalender frontend mencocokkan guru dan tanggal secara ternormalisasi', () => {
  assert.match(frontend, /function attendanceTeacherKey\(value\)/);
  assert.match(frontend, /attendanceTeacherKey\(a\.guru\) !== selectedGuruKey/);
  assert.match(frontend, /attendanceDateKey\(a\.date\)\.slice\(0, 7\) === month/);
});


test('form tambah/edit manual memakai daftar guru gabungan dan mempertahankan guru_id', () => {
  const populate = section(frontend, 'function populateEditAttendanceTeacherOptionsV65', 'window.openEditAbsen = function(recordId)');
  assert.match(populate, /getUniqueAbsensiGurus\(\)/);
  assert.match(populate, /data-guru-id=/);
  assert.match(populate, /selectedRecord\.guru_id/);
  assert.match(populate, /candidates\.length === 1/);

  const open = section(frontend, 'window.openEditAbsen = function(recordId)', 'window.closeEditAbsen');
  assert.match(open, /populateEditAttendanceTeacherOptionsV65\(existingRecord\)/);
  assert.match(open, /canManageGuruAttendanceV65\(\)/);

  const save = section(frontend, 'window.saveEditAbsen = async function()', 'window.deleteAbsenFromDetail');
  assert.match(save, /selectedGuruOption\.dataset\.guruName/);
  assert.match(save, /selectedGuruOption\.dataset\.guruId/);
  assert.match(save, /guru_id: guruId/);
});

test('tambah, edit, dan hapus kehadiran manual hanya tersedia untuk Bendahara', () => {
  assert.match(frontend, /function canManageGuruAttendanceV65\(\)[\s\S]*?=== 'bendahara'/);
  const detail = section(frontend, 'window.showKalenderDetail = function(dateStr)', 'window.closeKalenderDetail');
  assert.match(detail, /addManualButton\.classList\.toggle\('is-hidden', !canManageAttendance\)/);
  assert.match(detail, /const actionButtons = canManageAttendance/);

  for (const marker of [
    'window.openEditAbsen = function(recordId)',
    'window.saveEditAbsen = async function()',
    'window.deleteAbsenFromDetail = async function(recordId)',
    'window.deleteAbsenFromModal = async function()'
  ]) {
    const start = frontend.indexOf(marker);
    assert.notEqual(start, -1, 'fungsi ditemukan: ' + marker);
    const next = frontend.indexOf('\nwindow.', start + marker.length);
    const body = frontend.slice(start, next < 0 ? frontend.length : next);
    assert.match(body, /canManageGuruAttendanceV65\(\)/);
  }

  const history = section(frontend, 'function renderHistoryList(histData)', 'function updateReportChildList()');
  assert.match(history, /r\.isGuruAbsen && historyRole !== 'bendahara'/);
});
