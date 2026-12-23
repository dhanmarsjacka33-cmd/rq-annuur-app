/* ==========================================================
   RQ AN-NUUR — PEMERIKSA KONSISTENSI KEUANGAN
   Read-only: hanya menandai hal yang perlu diperiksa, tidak
   mengubah/menghapus transaksi apa pun.
   ========================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FinanceIntegrity = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function text(value) {
    return String(value == null ? '' : value).trim();
  }

  function norm(value) {
    return text(value).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
  }

  function date10(value) {
    if (value instanceof Date && !isNaN(value.getTime())) {
      return value.getFullYear() + '-' +
        String(value.getMonth() + 1).padStart(2, '0') + '-' +
        String(value.getDate()).padStart(2, '0');
    }
    return text(value).slice(0, 10);
  }

  function amount(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  function groupDuplicates(rows, fingerprint) {
    const groups = new Map();
    (rows || []).forEach(function (row, index) {
      const key = fingerprint(row);
      if (!key) return;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ row: row, index: index });
    });
    return Array.from(groups.values()).filter(function (items) {
      return items.length > 1;
    });
  }

  function analyze(keuRows, kasRows, today) {
    const keu = Array.isArray(keuRows) ? keuRows : [];
    const kas = Array.isArray(kasRows) ? kasRows : [];
    const currentDate = text(today);
    const sourceById = new Map();
    const markersBySource = new Map();
    const issues = {
      missingRecordId: [],
      duplicateRecordId: [],
      possibleDuplicatePayments: [],
      duplicateAutoIuran: [],
      orphanAutoIuran: [],
      unlinkedIuranToday: [],
      negativeSavings: []
    };

    keu.forEach(function (row, index) {
      const id = text(row.record_id || row.__backendId);
      if (!id) issues.missingRecordId.push({ sheet: 'KeuanganSantri', index: index + 1, student: text(row.child_name), category: text(row.kategori) });
      if (id && text(row.kategori) === 'Iuran Bulanan') sourceById.set(id, row);
    });
    kas.forEach(function (row, index) {
      const id = text(row.record_id || row.__backendId);
      if (!id) issues.missingRecordId.push({ sheet: 'BukuKas', index: index + 1, category: text(row.kategori) });
    });

    ['KeuanganSantri', 'BukuKas'].forEach(function (sheetName) {
      const rows = sheetName === 'KeuanganSantri' ? keu : kas;
      const seen = new Map();
      rows.forEach(function (row, index) {
        const id = text(row.record_id || row.__backendId);
        if (!id) return;
        if (!seen.has(id)) seen.set(id, []);
        seen.get(id).push(index + 1);
      });
      seen.forEach(function (indexes, id) {
        if (indexes.length > 1) issues.duplicateRecordId.push({ sheet: sheetName, recordId: id, rows: indexes });
      });
    });

    const paymentGroups = groupDuplicates(keu, function (row) {
      const category = norm(row.kategori);
      const student = norm(row.student_id || row.child_name);
      const date = date10(row.date);
      const value = amount(row.nominal);
      const period = norm(row.iuran_range);
      if (!student || !category || !date || value <= 0) return '';
      // Kandidat saja: cicilan atau input ganda yang sah masih mungkin terjadi.
      return [date, student, category, value, period].join('|');
    });
    paymentGroups.forEach(function (items) {
      const first = items[0].row;
      issues.possibleDuplicatePayments.push({
        date: date10(first.date),
        student: text(first.child_name || first.student_id),
        category: text(first.kategori),
        nominal: amount(first.nominal),
        period: text(first.iuran_range),
        recordIds: items.map(function (x) { return text(x.row.record_id || x.row.__backendId); }).filter(Boolean)
      });
    });

    kas.forEach(function (row) {
      const note = text(row.keterangan);
      const re = /\[AUTO-IURAN:([^\]]+)\]/g;
      let match;
      while ((match = re.exec(note)) !== null) {
        const sourceId = text(match[1]);
        if (!markersBySource.has(sourceId)) markersBySource.set(sourceId, []);
        markersBySource.get(sourceId).push(text(row.record_id || row.__backendId));
      }
    });

    markersBySource.forEach(function (cashIds, sourceId) {
      if (cashIds.length > 1) {
        issues.duplicateAutoIuran.push({ sourceRecordId: sourceId, bukuKasRecordIds: cashIds });
      }
      if (!sourceById.has(sourceId)) {
        issues.orphanAutoIuran.push({ sourceRecordId: sourceId, bukuKasRecordIds: cashIds });
      }
    });

    if (currentDate) {
      keu.forEach(function (row) {
        if (text(row.kategori) !== 'Iuran Bulanan' || date10(row.date) !== currentDate) return;
        const sourceId = text(row.record_id || row.__backendId);
        if (sourceId && markersBySource.has(sourceId)) return;

        // Cocokkan juga catatan manual lama supaya tidak salah menandai transaksi
        // yang sengaja sudah dimasukkan ke Buku Kas tanpa marker otomatis.
        const student = norm(row.child_name);
        const period = norm(row.iuran_range);
        const hasManualMatch = kas.some(function (cash) {
          const category = norm(cash.kategori);
          const note = norm(cash.keterangan);
          return text(cash.jenis) === 'Pemasukan' &&
            (category.indexOf('iuran') > -1 || category.indexOf('spp') > -1) &&
            date10(cash.date) === currentDate &&
            amount(cash.nominal) === amount(row.nominal) &&
            !!student && note.indexOf(student) > -1 &&
            (!period || note.indexOf(period) > -1);
        });
        if (!hasManualMatch) {
          issues.unlinkedIuranToday.push({
            recordId: sourceId,
            student: text(row.child_name),
            nominal: amount(row.nominal),
            period: text(row.iuran_range)
          });
        }
      });
    }

    const savings = new Map();
    keu.forEach(function (row) {
      const category = text(row.kategori);
      if (category !== 'Tabungan Masuk' && category !== 'Tarik Tabungan' && category !== 'Bayar Iuran dari Tabungan') return;
      const student = text(row.student_id || row.child_name);
      if (!student) return;
      const current = savings.get(student) || { student: text(row.child_name || student), balance: 0 };
      const value = Math.abs(amount(row.nominal));
      current.balance += category === 'Tabungan Masuk' ? value : -value;
      savings.set(student, current);
    });
    savings.forEach(function (item) {
      if (item.balance < 0) issues.negativeSavings.push(item);
    });

    const counts = {};
    Object.keys(issues).forEach(function (key) { counts[key] = issues[key].length; });
    const totalFindings = Object.keys(counts).reduce(function (sum, key) { return sum + counts[key]; }, 0);
    return {
      checked: { keuanganSantri: keu.length, bukuKas: kas.length, today: currentDate },
      counts: counts,
      totalFindings: totalFindings,
      issues: issues
    };
  }

  return { analyze: analyze };
});
