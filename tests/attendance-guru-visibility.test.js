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
  assert.match(backend, /raw\.match\(\/\^\(\\d\{1,2\}\)\[\\\/\.-\]\(\\d\{1,2\}\)\[\\\/\.-\]\(\\d\{4\}\)\$\/\)/);
});

test('rekap gaji memakai normalisasi tanggal dan nama guru yang konsisten', () => {
  const rekap = section(backend, 'function getRekapGaji(payload)', 'function getAllAppState(payload)');
  assert.match(rekap, /normalizeAbsensiDateV55\(rows\[i\]\[iD\], timeZone\)/);
  assert.match(rekap, /securityNormalizeNameV55\(rows\[i\]\[iG\]\) !== securityNormalizeNameV55\(gF\)/);
  assert.doesNotMatch(rekap, /rows\[i\]\[iD\]\.toString\(\)\.split\('T'\)/);
});

test('kalender backend memakai normalisasi tanggal dan nama guru', () => {
  const calendar = section(backend, 'function getKalenderGuru(payload)', 'function getRekapGaji(payload)');
  assert.match(calendar, /normalizeAbsensiDateV55\(rows\[i\]\[iD\], timeZone\)/);
  assert.match(calendar, /securityNormalizeNameV55\(rows\[i\]\[iG\]\) !== securityNormalizeNameV55\(gF\)/);
});

test('data AbsensiGuru mengirim tanggal lokal Sheet ke frontend', () => {
  const reader = section(backend, 'function fetchSimple(sheetName)', '  const res = {};');
  assert.match(reader, /sheetName === 'AbsensiGuru' && h\[j\] === 'date'/);
  assert.match(reader, /Utilities\.formatDate\(v, ss\.getSpreadsheetTimeZone\(\) \|\| 'Asia\/Jakarta', 'yyyy-MM-dd'\)/);
});

test('kalender dan pilihan gaji menyertakan guru dari riwayat AbsensiGuru', () => {
  assert.match(frontend, /function getUniqueAbsensiGurus\(\)/);
  assert.match(frontend, /concat\(recordsAbsensiGuru\.map/);
  assert.match(frontend, /const salaryList = getUniqueAbsensiGurus\(\)/);
  assert.match(frontend, /const guruList = getUniqueAbsensiGurus\(\)/);
});

test('kalender frontend mencocokkan guru dan tanggal secara ternormalisasi', () => {
  assert.match(frontend, /function attendanceTeacherKey\(value\)/);
  assert.match(frontend, /attendanceTeacherKey\(a\.guru\) !== selectedGuruKey/);
  assert.match(frontend, /attendanceDateKey\(a\.date\)\.slice\(0, 7\) === month/);
});
