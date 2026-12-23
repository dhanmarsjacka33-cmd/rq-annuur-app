const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze } = require('../docs/finance-integrity.js');

test('menandai marker iuran otomatis ganda', () => {
  const keu = [{ record_id: 'K1', kategori: 'Iuran Bulanan', child_name: 'Alya', nominal: 50000, date: '2026-12-08' }];
  const kas = [
    { record_id: 'B1', kategori: 'Iuran Bulanan', jenis: 'Pemasukan', nominal: 50000, keterangan: '[AUTO-IURAN:K1]' },
    { record_id: 'B2', kategori: 'Iuran Bulanan', jenis: 'Pemasukan', nominal: 50000, keterangan: '[AUTO-IURAN:K1]' }
  ];
  const result = analyze(keu, kas, '2026-12-08');
  assert.equal(result.counts.duplicateAutoIuran, 1);
  assert.equal(result.counts.unlinkedIuranToday, 0);
});

test('menandai marker tanpa transaksi sumber', () => {
  const result = analyze([], [
    { record_id: 'B1', keterangan: 'Pembayaran [AUTO-IURAN:HILANG]' }
  ], '2026-12-08');
  assert.equal(result.counts.orphanAutoIuran, 1);
});

test('menandai iuran hari ini yang belum tertaut, bukan iuran lama', () => {
  const keu = [
    { record_id: 'K1', kategori: 'Iuran Bulanan', child_name: 'Alya', nominal: 50000, date: '2026-12-08' },
    { record_id: 'K2', kategori: 'Iuran Bulanan', child_name: 'Bima', nominal: 50000, date: '2026-12-07' }
  ];
  const result = analyze(keu, [], '2026-12-08');
  assert.equal(result.counts.unlinkedIuranToday, 1);
  assert.equal(result.issues.unlinkedIuranToday[0].student, 'Alya');
});

test('catatan manual yang cocok tidak ditandai sebagai iuran belum tertaut', () => {
  const keu = [{ record_id: 'K1', kategori: 'Iuran Bulanan', child_name: 'Alya Putri', nominal: 50000, iuran_range: 'Desember 2026', date: '2026-12-08' }];
  const kas = [{ record_id: 'B1', jenis: 'Pemasukan', kategori: 'SPP/Iuran', nominal: 50000, date: '2026-12-08', keterangan: 'Iuran Alya Putri Desember 2026' }];
  const result = analyze(keu, kas, '2026-12-08');
  assert.equal(result.counts.unlinkedIuranToday, 0);
});

test('menampilkan kandidat pembayaran ganda dan saldo tabungan negatif', () => {
  const keu = [
    { record_id: 'K1', kategori: 'Iuran Bulanan', child_name: 'Alya', nominal: 50000, iuran_range: 'Desember 2026', date: '2026-12-08' },
    { record_id: 'K2', kategori: 'Iuran Bulanan', child_name: 'Alya', nominal: 50000, iuran_range: 'Desember 2026', date: '2026-12-08' },
    { record_id: 'K3', kategori: 'Tabungan Masuk', child_name: 'Bima', nominal: 10000, date: '2026-12-08' },
    { record_id: 'K4', kategori: 'Tarik Tabungan', child_name: 'Bima', nominal: 15000, date: '2026-12-08' }
  ];
  const result = analyze(keu, [], '2026-12-08');
  assert.equal(result.counts.possibleDuplicatePayments, 1);
  assert.equal(result.counts.negativeSavings, 1);
  assert.equal(result.issues.negativeSavings[0].balance, -5000);
});

test('pembayaran iuran dari tabungan mengurangi saldo dan tidak menambah kas tunai', () => {
  const keu = [
    { record_id: 'K1', kategori: 'Tabungan Masuk', child_name: 'Alya', nominal: 100000, date: '2026-12-08' },
    { record_id: 'K2', kategori: 'Bayar Iuran dari Tabungan', child_name: 'Alya', nominal: 50000, iuran_range: 'Desember 2026', date: '2026-12-08' }
  ];
  const result = analyze(keu, [], '2026-12-08');
  assert.equal(result.counts.negativeSavings, 0);
  assert.equal(result.counts.unlinkedIuranToday, 0);
});

test('tidak menganggap histori iuran lama tanpa marker sebagai gagal sinkron', () => {
  const keu = [{ record_id: 'K1', kategori: 'Iuran Bulanan', child_name: 'Alya', nominal: 50000, date: '2026-12-07' }];
  const result = analyze(keu, [], '2026-12-08');
  assert.equal(result.counts.unlinkedIuranToday, 0);
});
