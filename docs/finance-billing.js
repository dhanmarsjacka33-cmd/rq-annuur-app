/* ==========================================================
   RQ AN-NUUR — ATURAN AWAL TAGIHAN SPP
   Tanggal mulai belajar dibaca dari baris master santri di Data.
   Baris absensi/riwayat tidak pernah dipakai sebagai tanggal masuk.
   ========================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FinanceBilling = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function text(value) {
    return String(value == null ? '' : value).trim();
  }

  function norm(value) {
    return text(value).normalize('NFKC').replace(/\\s+/g, ' ').toLowerCase();
  }

  function validDateParts(year, month, day) {
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  }

  function dateKey(value) {
    if (value instanceof Date && !isNaN(value.getTime())) {
      return value.getFullYear() + '-' +
        String(value.getMonth() + 1).padStart(2, '0') + '-' +
        String(value.getDate()).padStart(2, '0');
    }

    const raw = text(value);
    if (!raw) return '';

    const iso = raw.match(/^(\\d{4})-(\\d{2})-(\\d{2})/);
    if (iso) {
      const year = Number(iso[1]), month = Number(iso[2]), day = Number(iso[3]);
      return validDateParts(year, month, day) ? iso[1] + '-' + iso[2] + '-' + iso[3] : '';
    }

    const local = raw.match(/^(\\d{1,2})[\\/.-](\\d{1,2})[\\/.-](\\d{4})$/);
    if (local) {
      const day = Number(local[1]), month = Number(local[2]), year = Number(local[3]);
      if (!validDateParts(year, month, day)) return '';
      return String(year).padStart(4, '0') + '-' +
        String(month).padStart(2, '0') + '-' +
        String(day).padStart(2, '0');
    }

    const parsed = new Date(raw);
    if (isNaN(parsed.getTime())) return '';
    return parsed.getFullYear() + '-' +
      String(parsed.getMonth() + 1).padStart(2, '0') + '-' +
      String(parsed.getDate()).padStart(2, '0');
  }

  function findEnrollmentDate(dataRows, childName, unit, kelas) {
    const wantedName = norm(childName);
    const wantedUnit = norm(unit);
    const wantedClass = norm(kelas);
    if (!wantedName) return '';

    const dates = (Array.isArray(dataRows) ? dataRows : []).filter(function (row) {
      if (!row || norm(row.child_name) !== wantedName) return false;
      if (wantedUnit && norm(row.unit) !== wantedUnit) return false;
      if (wantedClass && norm(row.kelas) !== wantedClass) return false;

      // Hanya baris master pendaftaran. Baris setoran, poin, dan absensi
      // tidak boleh menggeser tanggal mulai belajar.
      return !text(row.type) &&
        !text(row.attendance_type) &&
        !text(row.attendance_status);
    }).map(function (row) {
      return dateKey(row.date);
    }).filter(Boolean).sort();

    return dates.length ? dates[0] : '';
  }

  function getBillingWindow(today, enrollmentDate) {
    const todayKey = dateKey(today) || dateKey(new Date());
    const todayParts = todayKey.split('-').map(Number);
    const year = todayParts[0];
    const monthIndex = todayParts[1] - 1;
    const currentAbs = year * 12 + monthIndex;
    const academicStartYear = monthIndex >= 6 ? year : year - 1;
    const academicStartAbs = academicStartYear * 12 + 6;

    const enrolledKey = dateKey(enrollmentDate);
    let firstBillableAbs = academicStartAbs;
    if (enrolledKey) {
      const enrolledParts = enrolledKey.split('-').map(Number);
      const enrollmentAbs = enrolledParts[0] * 12 + enrolledParts[1] - 1;
      firstBillableAbs = Math.max(academicStartAbs, enrollmentAbs);
    }

    const months = [];
    for (let offset = 0; offset < 12; offset++) {
      const abs = academicStartAbs + offset;
      months.push({
        year: Math.floor(abs / 12),
        monthIndex: abs % 12,
        abs: abs,
        beforeEnrollment: abs < firstBillableAbs,
        billable: abs >= firstBillableAbs && abs <= currentAbs,
        future: abs > currentAbs
      });
    }

    return {
      currentAbs: currentAbs,
      academicStartAbs: academicStartAbs,
      firstBillableAbs: firstBillableAbs,
      enrollmentDate: enrolledKey,
      months: months
    };
  }

  return {
    dateKey: dateKey,
    findEnrollmentDate: findEnrollmentDate,
    getBillingWindow: getBillingWindow
  };
});
