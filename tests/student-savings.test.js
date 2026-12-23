const test = require('node:test');
const assert = require('node:assert/strict');
const Savings = require('../docs/student-savings.js');

test('mengurangi saldo untuk penarikan tabungan dan pembayaran iuran dari tabungan', () => {
  const rows = [
    { child_name: 'Alya', unit: 'TPQ', kelas: 'A', kategori: 'Tabungan Masuk', nominal: 150000 },
    { child_name: 'Alya', unit: 'TPQ', kelas: 'A', kategori: 'Tarik Tabungan', nominal: 20000 },
    { child_name: 'Alya', unit: 'TPQ', kelas: 'A', kategori: 'Bayar Iuran dari Tabungan', nominal: 50000 }
  ];
  assert.equal(Savings.getBalance(rows, { name: 'Alya', unit: 'TPQ', kelas: 'A' }), 80000);
});

test('mengutamakan student_id agar santri bernama sama tidak tercampur', () => {
  const rows = [
    { student_id: 'S1', child_name: 'Alya', unit: 'TPQ', kelas: 'A', kategori: 'Tabungan Masuk', nominal: 100000 },
    { student_id: 'S2', child_name: 'Alya', unit: 'TPQ', kelas: 'B', kategori: 'Tabungan Masuk', nominal: 90000 },
    { student_id: 'S2', child_name: 'Alya', unit: 'TPQ', kelas: 'B', kategori: 'Tarik Tabungan', nominal: 10000 }
  ];
  assert.equal(Savings.getBalance(rows, { studentId: 'S1', name: 'Alya', unit: 'TPQ', kelas: 'A' }), 100000);
});

test('transaksi lama tanpa student_id tetap dipetakan dengan nama dan konteksnya', () => {
  const rows = [
    { child_name: 'Alya', unit: 'TPQ', kelas: 'A', kategori: 'Tabungan Masuk', nominal: 70000 },
    { child_name: 'Alya', unit: 'TPQ', kelas: 'B', kategori: 'Tabungan Masuk', nominal: 30000 },
    { child_name: 'Alya', unit: 'TPQ', kelas: 'A', kategori: 'Tarik Tabungan', nominal: 20000 }
  ];
  assert.equal(Savings.getBalance(rows, { studentId: 'S1', name: 'Alya', unit: 'TPQ', kelas: 'A' }), 50000);
});

test('kategori pembayaran iuran dari tabungan juga dihitung sebagai iuran lunas', () => {
  assert.equal(Savings.isIuranPayment('Bayar Iuran dari Tabungan'), true);
  assert.equal(Savings.isSavingsDebit('Bayar Iuran dari Tabungan'), true);
  assert.equal(Savings.isIuranPayment('Tarik Tabungan'), false);
});
