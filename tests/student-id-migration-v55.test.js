const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function createSpreadsheetContext() {
  const writes = [];
  const datasets = {
    Data: [
      ['record_id', 'date', 'unit', 'kelas', 'child_name', 'type'],
      ['M1', '2026-01-01', 'TPQ', 'A', 'Alya Putri', ''],
      ['M2', '2026-01-01', 'TPQ', 'B', 'Bima Hasan', ''],
      ['M3', '2026-01-02', 'TPQ', 'C', 'Bima Hasan', ''],
      ['D1', '2026-12-01', 'TPQ', 'A', 'Alya Putri', 'Setoran Jilid'],
      ['D2', '2026-12-01', 'TPQ', 'B', 'Bima Hasan', 'Setoran Hafalan']
    ],
    KeuanganSantri: [
      ['record_id', 'date', 'child_name', 'kategori', 'nominal'],
      ['K1', '2026-12-01', 'Alya Putri', 'Iuran Bulanan', 50000],
      ['K2', '2026-12-01', 'Anak Tidak Terdaftar', 'Tabungan Masuk', 10000]
    ],
    FotoSantri: [
      ['record_id', 'child_name'],
      ['F1', 'Alya Putri'],
      ['F2', 'Bima Hasan']
    ],
    Pencapaian: [
      ['record_id', 'child_name'],
      ['P1', 'Alya Putri'],
      ['P2', 'Bima Hasan']
    ]
  };

  function makeSheet(name) {
    const rows = datasets[name];
    if (!rows) return null;
    return {
      getLastColumn() { return rows[0].length; },
      getLastRow() { return rows.length; },
      getDataRange() {
        return { getValues() { return rows.map(row => row.slice()); } };
      },
      getRange(row, col, numRows, numCols) {
        const h = numRows || 1;
        const w = numCols || 1;
        return {
          getValues() {
            const out = [];
            for (let r = 0; r < h; r++) {
              const source = rows[row - 1 + r] || [];
              const values = [];
              for (let k = 0; k < w; k++) values.push(source[col - 1 + k] === undefined ? '' : source[col - 1 + k]);
              out.push(values);
            }
            return out;
          },
          setValue(value) {
            while (rows.length < row) rows.push([]);
            while (rows[row - 1].length < col) rows[row - 1].push('');
            rows[row - 1][col - 1] = value;
            writes.push({ sheet: name, row, col });
          },
          setValues(values) {
            values.forEach((line, r) => {
              while (rows.length < row + r) rows.push([]);
              for (let k = 0; k < w; k++) rows[row - 1 + r][col - 1 + k] = line[k];
              writes.push({ sheet: name, row: row + r, col });
            });
          }
        };
      }
    };
  }

  const context = {
    SHEET_URL: 'memory://test',
    SpreadsheetApp: {
      openByUrl() {
        return { getSheetByName: makeSheet };
      }
    },
    LockService: {
      getScriptLock() {
        return { tryLock() { return true; }, releaseLock() {} };
      }
    },
    Utilities: {
      getUuid() { return '12345678-1234-1234-1234-123456789ABC'; }
    },
    console
  };
  vm.createContext(context);
  const source = fs.readFileSync(path.join(__dirname, '../backend/StudentIdMigrationV55.gs'), 'utf8');
  vm.runInContext(source, context, { filename: 'StudentIdMigrationV55.gs' });
  return { context, datasets, writes };
}

test('normalisasi menyamakan awalan M. dengan Muhammad', () => {
  const { context } = createSpreadsheetContext();
  assert.equal(context.studentIdNormalizeNameV55('M. Fulan'), 'muhammad fulan');
  assert.equal(context.studentIdNormalizeNameV55('Muhammad   Fulan'), 'muhammad fulan');
});

test('preview bersifat read-only dan menandai nama ambigu serta data tanpa master', () => {
  const { context, datasets, writes } = createSpreadsheetContext();
  const before = JSON.stringify(datasets);
  const result = context.previewStudentIdMigrationV55();
  assert.equal(result.mode, 'PREVIEW_READ_ONLY');
  assert.equal(result.totals.safeStudents, 1);
  assert.equal(result.totals.reviewStudents, 1);
  assert.equal(result.totals.unmatchedRows, 1);
  assert.equal(result.safeStudents[0].name, 'Alya Putri');
  assert.equal(result.needsManualReview[0].name, 'Bima Hasan');
  assert.equal(JSON.stringify(datasets), before);
  assert.equal(writes.length, 0);
});

test('penerapan menolak frasa konfirmasi yang salah tanpa menulis data', () => {
  const { context, writes } = createSpreadsheetContext();
  assert.throws(() => context.applyStudentIdMigrationV55('YA'));
  assert.equal(writes.length, 0);
});

test('penerapan hanya memberi ID kepada nama aman dan melewati nama ambigu/tidak dikenal', () => {
  const { context, datasets } = createSpreadsheetContext();
  const result = context.applyStudentIdMigrationV55('APPLY-STUDENT-ID-MIGRATION-V55');
  assert.equal(result.sukses, true);
  assert.equal(result.safeStudents, 1);
  assert.equal(result.skippedManualReviewStudents, 1);

  const dataHeaders = datasets.Data[0];
  const dataId = dataHeaders.indexOf('student_id');
  const dataName = dataHeaders.indexOf('child_name');
  assert.ok(dataId > -1);
  const alyaIds = datasets.Data.slice(1)
    .filter(row => row[dataName] === 'Alya Putri')
    .map(row => row[dataId]);
  assert.equal(alyaIds.length, 2);
  assert.ok(alyaIds[0]);
  assert.equal(alyaIds[0], alyaIds[1]);

  const bimaIds = datasets.Data.slice(1)
    .filter(row => row[dataName] === 'Bima Hasan')
    .map(row => row[dataId]);
  assert.deepEqual(bimaIds, ['', '', '']);

  const keuHeaders = datasets.KeuanganSantri[0];
  const keuId = keuHeaders.indexOf('student_id');
  assert.ok(datasets.KeuanganSantri[1][keuId]);
  assert.equal(datasets.KeuanganSantri[2][keuId], '');

  assert.ok(datasets.FotoSantri[1][datasets.FotoSantri[0].indexOf('student_id')]);
  assert.equal(datasets.FotoSantri[2][datasets.FotoSantri[0].indexOf('student_id')], '');
  assert.ok(datasets.Pencapaian[1][datasets.Pencapaian[0].indexOf('student_id')]);
  assert.equal(datasets.Pencapaian[2][datasets.Pencapaian[0].indexOf('student_id')], '');
});
