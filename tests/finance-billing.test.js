const test = require('node:test');
const assert = require('node:assert/strict');
const { findEnrollmentDate, getBillingWindow } = require('../docs/finance-billing.js');

const MASTER = function(name, unit, kelas, date, extra) {
  return Object.assign({
    child_name: name,
    unit: unit,
    kelas: kelas,
    type: '',
    attendance_type: '',
    attendance_status: '',
    date: date
  }, extra || {});
};

test('tanggal mulai memakai tanggal baris master, bukan riwayat absensi/setoran', () => {
  const rows = [
    MASTER('Alya', 'TPQ', 'A', '2026-10-15T12:00:00+07:00'),
    MASTER('Alya', 'TPQ', 'A', '2026-08-01T12:00:00+07:00', { type: 'Absensi', attendance_type: 'santri', attendance_status: 'Hadir' }),
    MASTER('Alya', 'TPQ', 'A', '2026-07-01T12:00:00+07:00', { type: 'Setoran Hafalan' })
  ];
  assert.equal(findEnrollmentDate(rows, 'Alya', 'TPQ', 'A'), '2026-10-15');
});

test('tanggal mulai tidak tertukar jika nama yang sama terdaftar di unit berbeda', () => {
  const rows = [
    MASTER('Alya', 'TPQ', 'A', '2026-10-15'),
    MASTER('Alya', 'PAUDQU', 'B', '2026-07-03')
  ];
  assert.equal(findEnrollmentDate(rows, 'Alya', 'TPQ', 'A'), '2026-10-15');
  assert.equal(findEnrollmentDate(rows, 'Alya', 'PAUDQU', 'B'), '2026-07-03');
});

test('santri masuk pertengahan Oktober mulai ditagih Oktober, bukan Juli-September', () => {
  const window = getBillingWindow('2026-12-20', '2026-10-17');
  assert.equal(window.firstBillableAbs, 2026 * 12 + 9);
  assert.deepEqual(
    window.months.filter(month => month.billable).map(month => month.monthIndex),
    [9, 10, 11]
  );
  assert.deepEqual(
    window.months.filter(month => month.beforeEnrollment).map(month => month.monthIndex),
    [6, 7, 8]
  );
});

test('santri yang mulai sebelum tahun ajaran tetap dihitung mulai Juli', () => {
  const window = getBillingWindow('2026-12-20', '2026-04-12');
  assert.equal(window.firstBillableAbs, 2026 * 12 + 6);
  assert.deepEqual(
    window.months.filter(month => month.billable).map(month => month.monthIndex),
    [6, 7, 8, 9, 10, 11]
  );
});

test('tanggal master kosong mempertahankan aturan lama mulai Juli', () => {
  const rows = [MASTER('Bima', 'TPQ', 'B', '')];
  const start = findEnrollmentDate(rows, 'Bima', 'TPQ', 'B');
  const window = getBillingWindow('2026-12-20', start);
  assert.equal(start, '');
  assert.equal(window.firstBillableAbs, 2026 * 12 + 6);
});

test('bulan sebelum masuk tidak ditagih dan bulan masa depan belum ditagih', () => {
  const window = getBillingWindow('2026-12-20', '2026-10-17');
  const july = window.months.find(month => month.monthIndex === 6);
  const january = window.months.find(month => month.monthIndex === 0 && month.year === 2027);
  assert.equal(july.beforeEnrollment, true);
  assert.equal(july.billable, false);
  assert.equal(january.future, true);
  assert.equal(january.billable, false);
});

test('status nonaktif menghentikan tagihan SPP setelah bulan efektif nonaktif', () => {
  const history = [{ status: 'nonaktif', date: '2026-10-17' }];
  const window = getBillingWindow('2026-12-20', '2026-07-05', history, 'nonaktif');
  assert.deepEqual(window.months.filter(month => month.billable).map(month => month.monthIndex), [6, 7, 8, 9]);
  assert.deepEqual(window.months.filter(month => month.inactiveGap).map(month => month.monthIndex), [10, 11]);
});

test('santri yang aktif kembali ditagih lagi sejak bulan aktif kembali tanpa menagih masa nonaktif', () => {
  const history = [
    { status: 'nonaktif', date: '2026-10-17' },
    { status: 'aktif', date: '2026-12-10' }
  ];
  const window = getBillingWindow('2026-12-20', '2026-07-05', history, 'aktif');
  assert.deepEqual(window.months.filter(month => month.billable).map(month => month.monthIndex), [6, 7, 8, 9, 11]);
  assert.deepEqual(window.months.filter(month => month.inactiveGap).map(month => month.monthIndex), [10]);
});

test('status nonaktif lama tanpa tanggal riwayat dihentikan mulai bulan berjalan', () => {
  const window = getBillingWindow('2026-12-20', '2026-07-05', [], 'nonaktif');
  assert.deepEqual(window.months.filter(month => month.billable).map(month => month.monthIndex), [6, 7, 8, 9, 10, 11]);
});
