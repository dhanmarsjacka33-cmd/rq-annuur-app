/* ==========================================================
   RQ AN-NUUR — ATURAN TAGIHAN & STATUS PENDAFTARAN SANTRI
   Tanggal masuk dan riwayat aktif/nonaktif dibaca dari baris
   master Data per lembaga/kelas. Baris absensi/riwayat diabaikan.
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
    return text(value).normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();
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

    const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) {
      const year = Number(iso[1]), month = Number(iso[2]), day = Number(iso[3]);
      return validDateParts(year, month, day) ? iso[1] + '-' + iso[2] + '-' + iso[3] : '';
    }

    const local = raw.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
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

  function isMasterRow(row, childName, unit, kelas) {
    if (!row || text(row.type) || text(row.attendance_type) || text(row.attendance_status)) return false;
    if (!text(row.child_name) || !text(row.unit) || !text(row.kelas)) return false;
    if (childName && norm(row.child_name) !== norm(childName)) return false;
    if (unit && norm(row.unit) !== norm(unit)) return false;
    if (kelas && norm(row.kelas) !== norm(kelas)) return false;
    return true;
  }

  function matchingMasterRows(dataRows, childName, unit, kelas) {
    return (Array.isArray(dataRows) ? dataRows : []).filter(function (row) {
      return isMasterRow(row, childName, unit, kelas);
    });
  }

  function parseStatusHistory(value) {
    if (Array.isArray(value)) {
      return value.map(function (item) {
        return {
          status: text(item && item.status).toLowerCase(),
          date: dateKey(item && item.date)
        };
      }).filter(function (item) {
        return ['aktif', 'nonaktif'].indexOf(item.status) > -1 && !!item.date;
      }).filter(function(item, index, all) {
        return all.findIndex(function(other) {
          return other.status === item.status && other.date === item.date;
        }) === index;
      }).sort(function (a, b) {
        return a.date.localeCompare(b.date);
      });
    }

    const raw = text(value);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parseStatusHistory(parsed) : [];
    } catch (error) {
      return [];
    }
  }

  function getStudentState(dataRows, childName, unit, kelas) {
    const rows = matchingMasterRows(dataRows, childName, unit, kelas);
    if (!rows.length) {
      return { status: 'aktif', enrollmentDate: '', statusHistory: [], lastInactiveDate: '', found: false };
    }

    const enrollmentDates = rows.map(function (row) { return dateKey(row.date); })
      .filter(Boolean).sort();
    const history = [];
    rows.forEach(function (row) {
      parseStatusHistory(row.student_status_history).forEach(function (item) {
        history.push(item);
      });
    });
    const statusHistory = parseStatusHistory(history);

    const legacyInactive = rows.some(function(row) {
      return ['nonaktif', 'inactive', 'arsip'].indexOf(text(row.student_status).toLowerCase()) > -1;
    });
    let status = legacyInactive ? 'nonaktif' : 'aktif';
    if (statusHistory.length) status = statusHistory[statusHistory.length - 1].status;

    const latestInactive = statusHistory.filter(function (item) {
      return item.status === 'nonaktif';
    }).map(function (item) { return item.date; }).sort().pop() || '';

    return {
      status: status,
      enrollmentDate: enrollmentDates[0] || '',
      statusHistory: statusHistory,
      lastInactiveDate: latestInactive,
      found: true
    };
  }

  function getBillingWindow(today, enrollmentDate, statusHistory, currentStatus) {
    const todayKey = dateKey(today) || dateKey(new Date());
    const todayParts = todayKey.split('-').map(Number);
    const year = todayParts[0];
    const monthIndex = todayParts[1] - 1;
    const currentAbs = year * 12 + monthIndex;
    const academicStartYear = monthIndex >= 6 ? year : year - 1;
    const academicStartAbs = academicStartYear * 12 + 6;
    const academicStartDate = String(academicStartYear).padStart(4, '0') + '-07-01';

    const enrolledKey = dateKey(enrollmentDate);
    let firstBillableAbs = academicStartAbs;
    let activeStart = academicStartDate;
    if (enrolledKey) {
      const enrolledParts = enrolledKey.split('-').map(Number);
      const enrollmentAbs = enrolledParts[0] * 12 + enrolledParts[1] - 1;
      firstBillableAbs = Math.max(academicStartAbs, enrollmentAbs);
      activeStart = enrolledKey;
    }

    let history = parseStatusHistory(statusHistory);
    if (!history.length && String(currentStatus || '').trim().toLowerCase() === 'nonaktif') {
      // Status nonaktif legacy tanpa tanggal historis: hentikan tagihan mulai bulan ini.
      history = [{ status: 'nonaktif', date: todayKey }];
    }

    const intervals = [];
    let activeFrom = activeStart;
    history.forEach(function (event) {
      if (event.date < activeStart || event.date > todayKey) return;
      if (event.status === 'nonaktif') {
        if (activeFrom) intervals.push({ start: activeFrom, end: event.date });
        activeFrom = '';
      } else if (event.status === 'aktif' && !activeFrom) {
        activeFrom = event.date;
      }
    });
    if (activeFrom) intervals.push({ start: activeFrom, end: todayKey });

    const months = [];
    for (let offset = 0; offset < 12; offset++) {
      const abs = academicStartAbs + offset;
      const monthYear = Math.floor(abs / 12);
      const monthNumber = abs % 12;
      const monthStart = String(monthYear).padStart(4, '0') + '-' +
        String(monthNumber + 1).padStart(2, '0') + '-01';
      const nextMonth = new Date(monthYear, monthNumber + 1, 1);
      const monthEndDate = new Date(nextMonth.getTime() - 86400000);
      const monthEnd = dateKey(monthEndDate);
      const overlapsActivePeriod = intervals.some(function (interval) {
        return interval.start <= monthEnd && interval.end >= monthStart;
      });
      const beforeEnrollment = abs < firstBillableAbs;
      const future = abs > currentAbs;
      const billable = !beforeEnrollment && !future && overlapsActivePeriod;
      months.push({
        year: monthYear,
        monthIndex: monthNumber,
        abs: abs,
        beforeEnrollment: beforeEnrollment,
        billable: billable,
        future: future,
        inactiveGap: !beforeEnrollment && !future && !overlapsActivePeriod
      });
    }

    return {
      currentAbs: currentAbs,
      academicStartAbs: academicStartAbs,
      firstBillableAbs: firstBillableAbs,
      enrollmentDate: enrolledKey,
      statusHistory: history,
      intervals: intervals,
      months: months
    };
  }

  function formatDisplayName(value) {
    const words = text(value).replace(/\s+/g, ' ').toLowerCase().split(' ').filter(Boolean);
    return words.map(function (word) {
      return word.charAt(0).toLocaleUpperCase('id-ID') + word.slice(1);
    }).join(' ');
  }

  function findEnrollmentDate(dataRows, childName, unit, kelas) {
    return matchingMasterRows(dataRows, childName, unit, kelas)
      .map(function(row) { return dateKey(row.date); })
      .filter(Boolean)
      .sort()[0] || '';
  }

  return {
    dateKey: dateKey,
    findEnrollmentDate: findEnrollmentDate,
    isMasterRow: isMasterRow,
    matchingMasterRows: matchingMasterRows,
    parseStatusHistory: parseStatusHistory,
    getStudentState: getStudentState,
    getBillingWindow: getBillingWindow,
    formatDisplayName: formatDisplayName
  };
});
