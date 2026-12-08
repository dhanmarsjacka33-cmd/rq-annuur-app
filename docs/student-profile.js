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

  function buildProfiles(dataRows, linkedNames) {
    const rows = Array.isArray(dataRows) ? dataRows : [];
    const allowed = Array.isArray(linkedNames) && linkedNames.length
      ? new Set(linkedNames.map(normalizeName).filter(Boolean))
      : null;
    const profilesByKey = new Map();
    const keysByName = new Map();

    rows.forEach(function (row) {
      const name = text(row && row.child_name);
      const type = text(row && row.type);
      if (!name || type) return;
      const normalized = normalizeName(name);
      if (!normalized || (allowed && !allowed.has(normalized))) return;

      const studentId = text(row.student_id);
      const unit = text(row.unit);
      const kelas = text(row.kelas);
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
          masterRows: 0,
          identityNeedsReview: false
        });
      }
      const profile = profilesByKey.get(key);
      profile.masterRows++;
      if (!profile.unit && unit) profile.unit = unit;
      if (!profile.kelas && kelas) profile.kelas = kelas;
      if (unit || kelas) {
        const classLabel = [unit, kelas].filter(Boolean).join(' · ');
        if (classLabel && profile.classes.indexOf(classLabel) === -1) profile.classes.push(classLabel);
      }
      if (!keysByName.has(normalized)) keysByName.set(normalized, new Set());
      keysByName.get(normalized).add(key);
    });

    // Wali may only be linked by name in the current account schema.
    // Keep the requested name visible, but flag it when no master row exists.
    if (allowed) {
      linkedNames.forEach(function (linked) {
        const normalized = normalizeName(linked);
        if (!normalized) return;
        const hasProfile = Array.from(profilesByKey.values()).some(function (p) {
          return p.normalizedName === normalized;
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
    if (profile.legacyLinkAmbiguous || profile.identityNeedsReview) return false;
    if (normalizeName(row.child_name) !== profile.normalizedName) return false;

    const rowUnit = text(row.unit);
    const rowClass = text(row.kelas);
    if (profile.unit && rowUnit && rowUnit !== profile.unit) return false;
    if (profile.kelas && rowClass && rowClass !== profile.kelas) return false;

    // Photos and achievements do not carry unit/class in the current schema.
    // They can only be linked by name when that name is unambiguous.
    if (allowNameOnly && (!rowUnit && !rowClass)) return !profile.identityNeedsReview;
    return true;
  }

  function selectRows(profile, rows, allowNameOnly) {
    return (Array.isArray(rows) ? rows : []).filter(function (row) {
      return matchesProfile(profile, row, !!allowNameOnly);
    });
  }

  return {
    normalizeName: normalizeName,
    buildProfiles: buildProfiles,
    matchesProfile: matchesProfile,
    selectRows: selectRows
  };
});
