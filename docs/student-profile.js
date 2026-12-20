(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.StudentProfileTools = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function text(value) {
    return String(value == null ? '' : value).trim();
  }

  function normalizeName(value) {
    if (!value) return '';
    let s = String(value).normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
      .toLowerCase()
      .replace(/[\p{P}\p{S}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const words = s ? s.split(' ') : [];
    if (words[0] === 'm') words[0] = 'muhammad';
    return words.join(' ');
  }

  function contextLabel(context) {
    const parts = text(context).toLowerCase().split('|');
    if (parts.length < 2 || !parts[0] || !parts[1]) return '';
    const unitLabels = { tpq: 'TPQ', tkq: 'TKQ', rtq: 'RTQ', bimbel: 'Bimbel' };
    const unit = parts[0];
    const kelas = parts.slice(1).join('|');
    const unitLabel = unitLabels[unit] || (unit.charAt(0).toUpperCase() + unit.slice(1));
    const classLabel = kelas.length <= 2
      ? kelas.toUpperCase()
      : kelas.charAt(0).toUpperCase() + kelas.slice(1);
    return unitLabel + ' · ' + classLabel;
  }

  function buildProfiles(dataRows, linkedNames, studentContexts) {
    const rows = Array.isArray(dataRows) ? dataRows : [];
    const allowed = Array.isArray(linkedNames)
      ? new Set(linkedNames.map(normalizeName).filter(Boolean))
      : null;
    const canonicalContexts = studentContexts && typeof studentContexts === 'object'
      ? studentContexts
      : {};
    const profilesByKey = new Map();
    const keysByName = new Map();

    rows.forEach(function (row) {
      const name = text(row && row.child_name);
      const type = text(row && row.type);
      const attendanceType = text(row && row.attendance_type);
      const attendanceStatus = text(row && row.attendance_status);
      const unit = text(row && row.unit);
      const kelas = text(row && row.kelas);

      // Master profil harus benar-benar baris master: type, attendance_type,
      // dan attendance_status kosong, serta unit dan kelas tersedia.
      if (!name || type || attendanceType || attendanceStatus || !unit || !kelas) return;

      const normalized = normalizeName(name);
      if (!normalized || (allowed && !allowed.has(normalized))) return;

      const studentId = text(row.student_id);
      const key = studentId
        ? 'ID:' + studentId
        : 'LEGACY:' + normalized + '|' + unit + '|' + kelas;

      if (!profilesByKey.has(key)) {
        profilesByKey.set(key, {
          key: key,
          student_id: studentId,
          name: name,
          normalizedName: normalized,
          unit: unit,
          kelas: kelas,
          classes: [],
          contexts: [],
          multiContext: false,
          masterRows: 0,
          identityNeedsReview: false
        });
      }

      const profile = profilesByKey.get(key);
      profile.masterRows++;
      if (!profile.unit && unit) profile.unit = unit;
      if (!profile.kelas && kelas) profile.kelas = kelas;

      const context = unit.toLowerCase() + '|' + kelas.toLowerCase();
      if (profile.contexts.indexOf(context) === -1) profile.contexts.push(context);
      const classLabel = [unit, kelas].join(' · ');
      if (profile.classes.indexOf(classLabel) === -1) profile.classes.push(classLabel);

      if (!keysByName.has(normalized)) keysByName.set(normalized, new Set());
      keysByName.get(normalized).add(key);
    });

    // Wali may only be linked by name in the current account schema.
    // Keep the requested name visible, but flag it when no master row exists.
    if (allowed) {
      linkedNames.forEach(function (linked) {
        const normalized = normalizeName(linked);
        if (!normalized) return;
        const hasProfile = Array.from(profilesByKey.values()).some(function (profile) {
          return profile.normalizedName === normalized;
        });
        if (hasProfile) return;

        const key = 'LEGACY:' + normalized + '||';
        profilesByKey.set(key, {
          key: key,
          student_id: '',
          name: text(linked),
          normalizedName: normalized,
          unit: '',
          kelas: '',
          classes: [],
          contexts: [],
          multiContext: false,
          masterRows: 0,
          identityNeedsReview: true,
          missingMaster: true
        });
        if (!keysByName.has(normalized)) keysByName.set(normalized, new Set());
        keysByName.get(normalized).add(key);
      });
    }

    const profiles = Array.from(profilesByKey.values());
    profiles.forEach(function (profile) {
      // contexts_json di MasterSantri adalah sumber resmi seluruh konteks.
      // Konteks tidak selalu memiliki baris master pada sheet Data.
      const savedContexts = profile.student_id && Array.isArray(canonicalContexts[profile.student_id])
        ? canonicalContexts[profile.student_id]
        : [];
      savedContexts.forEach(function (value) {
        const context = text(value).toLowerCase();
        if (!context || context.indexOf('|') < 1) return;
        if (profile.contexts.indexOf(context) === -1) profile.contexts.push(context);
        const label = contextLabel(context);
        if (label && profile.classes.indexOf(label) === -1) profile.classes.push(label);
      });
      profile.multiContext = profile.contexts.length > 1;

      const sameNameKeys = keysByName.get(profile.normalizedName);
      profile.legacyLinkAmbiguous = !!(sameNameKeys && sameNameKeys.size > 1) ||
        !profile.student_id && profile.masterRows !== 1;
      profile.identityNeedsReview = !!profile.identityNeedsReview ||
        !profile.student_id && profile.masterRows !== 1 ||
        !!(sameNameKeys && sameNameKeys.size > 1);
      profile.label = profile.name +
        (profile.classes.length ? ' — ' + profile.classes.join(', ') : '') +
        (profile.legacyLinkAmbiguous ? ' · riwayat lama perlu verifikasi' : '');
    });

    return profiles.sort(function (a, b) {
      return a.name.localeCompare(b.name, 'id') ||
        a.unit.localeCompare(b.unit, 'id') ||
        a.kelas.localeCompare(b.kelas, 'id');
    });
  }

  function matchesProfile(profile, row, allowNameOnly) {
    if (!profile || !row) return false;
    const profileId = text(profile.student_id);
    const rowId = text(row.student_id);
    if (profileId && rowId) return profileId === rowId;
    if (rowId && !profileId) return false;

    // Identitas lintas konteks wajib memakai ID yang sama pada setiap catatan.
    // Ini mencegah transaksi/foto lama tertaut hanya karena nama cocok.
    if (profileId && profile.multiContext) return false;
    if (profile.legacyLinkAmbiguous || profile.identityNeedsReview) return false;
    if (normalizeName(row.child_name) !== profile.normalizedName) return false;

    const rowUnit = text(row.unit);
    const rowClass = text(row.kelas);
    if (profile.unit && rowUnit && rowUnit !== profile.unit) return false;
    if (profile.kelas && rowClass && rowClass !== profile.kelas) return false;

    // Foto/pencapaian tanpa konteks hanya dapat ditautkan berdasarkan nama
    // bila profil satu-konteks dan tidak ambigu.
    if (allowNameOnly && (!rowUnit && !rowClass)) return !profile.identityNeedsReview;
    return true;
  }

  function selectRows(profile, rows, allowNameOnly) {
    return (Array.isArray(rows) ? rows : []).filter(function (row) {
      return matchesProfile(profile, row, !!allowNameOnly);
    });
  }

  function sumPoints(profile, rows) {
    return selectRows(profile, rows, false).reduce(function (total, row) {
      return row && row.type === 'Poin'
        ? total + (Number(row.points) || 0)
        : total;
    }, 0);
  }

  // Riwayat transaksi tanpa student_id tetap ditampilkan sebagai kandidat lama.
  // Catatan ini tidak dianggap tertaut dan tidak boleh masuk hitungan otomatis.
  function selectUnlinkedRows(profile, rows) {
    if (!profile) return [];
    const profileContexts = Array.isArray(profile.contexts)
      ? profile.contexts.map(function (value) { return text(value).toLowerCase(); })
      : [];

    return (Array.isArray(rows) ? rows : []).filter(function (row) {
      if (!row || text(row.student_id)) return false;
      if (normalizeName(row.child_name) !== profile.normalizedName) return false;

      const rowUnit = text(row.unit).toLowerCase();
      const rowClass = text(row.kelas).toLowerCase();

      // Jika transaksi lama menyimpan konteks, tampilkan hanya bila konteks
      // tersebut termasuk salah satu konteks resmi profil.
      if (profileContexts.length) {
        const matchesKnownContext = profileContexts.some(function (context) {
          const parts = context.split('|');
          return (!rowUnit || parts[0] === rowUnit) &&
            (!rowClass || parts.slice(1).join('|') === rowClass);
        });
        if ((rowUnit || rowClass) && !matchesKnownContext) return false;
      } else {
        if (profile.unit && rowUnit && rowUnit !== text(profile.unit).toLowerCase()) return false;
        if (profile.kelas && rowClass && rowClass !== text(profile.kelas).toLowerCase()) return false;
      }

      // Baris tanpa konteks tetap ditampilkan sebagai kandidat verifikasi,
      // bukan sebagai transaksi yang sudah dipastikan milik profil ini.
      return true;
    });
  }

  function formatDisplayName(value) {
    const normalized = normalizeName(value);
    return normalized.split(' ').filter(Boolean).map(function(word) {
      return word.charAt(0).toLocaleUpperCase('id-ID') + word.slice(1);
    }).join(' ');
  }

  return {
    normalizeName: normalizeName,
    formatDisplayName: formatDisplayName,
    buildProfiles: buildProfiles,
    matchesProfile: matchesProfile,
    selectRows: selectRows,
    sumPoints: sumPoints,
    selectUnlinkedRows: selectUnlinkedRows
  };
});
