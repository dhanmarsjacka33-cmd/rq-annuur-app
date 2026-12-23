/* ==========================================================
   RQ AN-NUUR — LEDGER TABUNGAN SANTRI
   Saldo dihitung dari transaksi masuk dikurangi penarikan
   dan pembayaran iuran yang bersumber dari tabungan.
   ========================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.StudentSavings = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEPOSIT = 'Tabungan Masuk';
  const WITHDRAWAL = 'Tarik Tabungan';
  const IURAN_FROM_SAVINGS = 'Bayar Iuran dari Tabungan';

  function text(value) {
    return String(value == null ? '' : value).normalize('NFKC').trim();
  }

  function norm(value) {
    return text(value).replace(/\\s+/g, ' ').toLowerCase();
  }

  function isSavingsDebit(category) {
    const value = text(category);
    return value === WITHDRAWAL || value === IURAN_FROM_SAVINGS;
  }

  function isIuranPayment(category) {
    const value = text(category);
    return value === 'Iuran Bulanan' || value === IURAN_FROM_SAVINGS;
  }

  function matchesStudent(row, student) {
    const target = student || {};
    const targetName = norm(target.name || target.child_name);
    const rowName = norm(row && row.child_name);
    if (targetName && rowName !== targetName) return false;

    const targetId = text(target.studentId || target.student_id);
    const rowId = text(row && (row.student_id || row.studentId));
    if (targetId && rowId) return targetId === rowId;

    const targetUnit = norm(target.unit);
    const rowUnit = norm(row && row.unit);
    if (targetUnit && rowUnit && targetUnit !== rowUnit) return false;

    const targetClass = norm(target.kelas || target.className);
    const rowClass = norm(row && row.kelas);
    if (targetClass && rowClass && targetClass !== rowClass) return false;

    return !!targetName || (!!targetId && !!rowId && targetId === rowId);
  }

  function getBalance(rows, student) {
    let balance = 0;
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      if (!matchesStudent(row, student)) return;
      const category = text(row.kategori);
      const amount = Math.abs(Number(row.nominal) || 0);
      if (!Number.isFinite(amount) || amount <= 0) return;
      if (category === DEPOSIT) balance += amount;
      else if (isSavingsDebit(category)) balance -= amount;
    });
    return Math.round(balance);
  }

  return {
    categories: {
      deposit: DEPOSIT,
      withdrawal: WITHDRAWAL,
      iuranFromSavings: IURAN_FROM_SAVINGS
    },
    isSavingsDebit: isSavingsDebit,
    isIuranPayment: isIuranPayment,
    getBalance: getBalance
  };
});
