const fs = require('node:fs');
const appSource = fs.readFileSync('docs/app.js', 'utf8');
const htmlSource = fs.readFileSync('docs/index.html', 'utf8');
const serviceWorkerSource = fs.readFileSync('docs/sw.js', 'utf8');
const backendSource = fs.readFileSync('backend/Code.gs', 'utf8');
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildProfiles, selectRows, selectUnlinkedRows, normalizeName, sumPoints } = require('../docs/student-profile.js');

test('normalisasi nama menangani tanda baca, aksen, dan awalan M.', () => {
  assert.equal(normalizeName('M. Fúlan'), 'muhammad fulan');
  assert.equal(normalizeName('Muhammad   Fulan'), 'muhammad fulan');
});

test('dua ejaan Alhazyf dipetakan ke profil dan nama baku yang sama', () => {
  assert.equal(normalizeName('Al-Hazyf Yusuf Firdaus'), 'alhazyf yusuf firdaus');
  assert.equal(normalizeName('Alhazyf Yusuf Firdaus'), 'alhazyf yusuf firdaus');
  const profiles = buildProfiles([
    { child_name: 'Al-Hazyf Yusuf Firdaus', unit: 'TPQ', kelas: 'B', type: '', student_id: 'STU_ALHAZYF' },
    { child_name: 'Alhazyf Yusuf Firdaus', unit: 'TPQ', kelas: 'B', type: 'Setoran Jilid', student_id: 'STU_ALHAZYF' }
  ]);
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].student_id, 'STU_ALHAZYF');
  assert.equal(selectRows(profiles[0], [
    { child_name: 'Al-Hazyf Yusuf Firdaus', unit: 'TPQ', kelas: 'B', type: 'Poin', student_id: 'STU_ALHAZYF' },
    { child_name: 'Alhazyf Yusuf Firdaus', unit: 'TPQ', kelas: 'B', type: 'Poin', student_id: 'STU_ALHAZYF' }
  ]).length, 2);
});

test('nama sama di kelas berbeda tidak digabung dengan riwayat tanpa student_id', () => {
  const profiles = buildProfiles([
    { child_name: 'Alya Putri', unit: 'TPQ', kelas: 'A', type: '' },
    { child_name: 'Alya Putri', unit: 'TPQ', kelas: 'B', type: '' }
  ]);
  assert.equal(profiles.length, 2);
  assert.ok(profiles.every(profile => profile.legacyLinkAmbiguous));
  const legacyRecord = { child_name: 'Alya Putri', unit: 'TPQ', kelas: 'A', type: 'Setoran Jilid' };
  // Jangan gabungkan ke data utama secara otomatis, tetapi jangan sembunyikan
  // dari pengguna: tampilkan sebagai kandidat pada konteks yang cocok.
  assert.equal(selectRows(profiles[0], [legacyRecord]).length, 0);
  assert.equal(selectRows(profiles[1], [legacyRecord]).length, 0);
  assert.equal(selectUnlinkedRows(profiles[0], [legacyRecord]).length, 1);
  assert.equal(selectUnlinkedRows(profiles[1], [legacyRecord]).length, 0);
});

test('student_id menggabungkan catatan dengan ID sama dan memisahkan ID berbeda', () => {
  const profiles = buildProfiles([
    { child_name: 'Alya Putri', unit: 'TPQ', kelas: 'A', type: '', student_id: 'SID_A' },
    { child_name: 'Alya Putri', unit: 'TPQ', kelas: 'B', type: '', student_id: 'SID_B' }
  ]);
  assert.equal(profiles.length, 2);
  const sidA = profiles.find(profile => profile.student_id === 'SID_A');
  const rows = [
    { child_name: 'Alya Putri', student_id: 'SID_A', type: 'Setoran Jilid' },
    { child_name: 'Alya Putri', student_id: 'SID_B', type: 'Setoran Hafalan' },
    { child_name: 'Alya Putri', type: 'Setoran Buku' }
  ];
  assert.equal(selectRows(sidA, rows).length, 1);
});

test('profil legacy yang unik dapat menghubungkan riwayat dan foto lama', () => {
  const [profile] = buildProfiles([
    { child_name: 'Bima Hasan', unit: 'TPQ', kelas: 'C', type: '' }
  ]);
  assert.equal(profile.identityNeedsReview, false);
  assert.equal(profile.legacyLinkAmbiguous, false);
  assert.equal(selectRows(profile, [
    { child_name: 'Bima Hasan', unit: 'TPQ', kelas: 'C', type: 'Setoran Jilid' }
  ]).length, 1);
  assert.equal(selectRows(profile, [
    { child_name: 'Bima Hasan', url: 'https://drive.google.com/file/d/abc' }
  ], true).length, 1);
});

test('akun Wali hanya membangun profil untuk nama yang ditautkan dan menandai tanpa master', () => {
  const profiles = buildProfiles([
    { child_name: 'Alya Putri', unit: 'TPQ', kelas: 'A', type: '' },
    { child_name: 'Bima Hasan', unit: 'TPQ', kelas: 'B', type: '' }
  ], ['Alya Putri', 'Anak Tidak Terdaftar']);
  assert.deepEqual(profiles.map(profile => profile.name).sort(), ['Alya Putri', 'Anak Tidak Terdaftar']);
  const missing = profiles.find(profile => profile.name === 'Anak Tidak Terdaftar');
  assert.equal(missing.identityNeedsReview, true);
  assert.equal(selectRows(missing, [
    { child_name: 'Anak Tidak Terdaftar', type: 'Setoran Jilid' }
  ]).length, 0);
});

test('daftar tertaut kosong menghasilkan nol profil, bukan seluruh santri', () => {
  const profiles = buildProfiles([
    { child_name: 'Alya Putri', unit: 'TPQ', kelas: 'A', type: '' },
    { child_name: 'Bima Hasan', unit: 'TPQ', kelas: 'B', type: '' }
  ], []);
  assert.equal(profiles.length, 0);
});


test('identitas lintas konteks memakai contexts_json dan memisahkan transaksi lama tanpa ID', () => {
  const [profile] = buildProfiles([
    { child_name: 'Septian Sugiharto', unit: 'TPQ', kelas: 'A', type: '', student_id: 'SID_1' },
    // Baris absensi bertipe kosong bukan master tambahan.
    { child_name: 'Septian Sugiharto', unit: 'TPQ', kelas: 'A', type: '', attendance_type: 'murid', attendance_status: 'Hadir', student_id: 'SID_1' }
  ], null, {
    SID_1: ['tpq|a', 'tkq|b']
  });

  assert.equal(profile.student_id, 'SID_1');
  assert.equal(profile.masterRows, 1);
  assert.equal(profile.multiContext, true);
  assert.deepEqual(profile.contexts.sort(), ['tkq|b', 'tpq|a']);

  const financeRows = [
    { record_id: 'keu-linked-a', child_name: 'Septian Sugiharto', unit: 'TPQ', kelas: 'A', student_id: 'SID_1' },
    { record_id: 'keu-linked-b', child_name: 'Septian Sugiharto', unit: 'TKQ', kelas: 'B', student_id: 'SID_1' },
    // Tiga transaksi sebelum/awal migrasi tetap ditampilkan sebagai kandidat.
    { record_id: 'keu-unlinked-1', child_name: 'Septian Sugiharto', unit: 'TKQ', kelas: 'B', student_id: '' },
    { record_id: 'keu-unlinked-2', child_name: 'Septian Sugiharto', unit: 'TKQ', kelas: 'B', student_id: '' },
    { record_id: 'keu-unlinked-3', child_name: 'Septian Sugiharto', student_id: '' },
    // Konteks eksplisit di luar profil tidak boleh ikut tampil.
    { record_id: 'keu-other-context', child_name: 'Septian Sugiharto', unit: 'RTQ', kelas: 'A', student_id: '' }
  ];
  assert.deepEqual(
    selectRows(profile, financeRows).map(row => row.record_id),
    ['keu-linked-a', 'keu-linked-b']
  );
  // Transaksi tanpa ID tetap terlihat sebagai kandidat lama, tetapi terpisah
  // dari transaksi yang sudah tertaut dan tidak masuk hitungan otomatis.
  const unlinkedLegacyRows = selectUnlinkedRows(profile, financeRows);
  assert.deepEqual(
    unlinkedLegacyRows.map(row => row.record_id),
    ['keu-unlinked-1', 'keu-unlinked-2', 'keu-unlinked-3']
  );
  assert.ok(unlinkedLegacyRows.every(row => !row.student_id));

  const legacyAcademic = [
    { record_id: 'setoran-lama', child_name: 'Septian Sugiharto', unit: 'TKQ', kelas: 'B', type: 'Setoran Hafalan', student_id: '' },
    { record_id: 'absen-lama', child_name: 'Septian Sugiharto', unit: 'TPQ', kelas: 'A', attendance_status: 'Hadir', student_id: '' },
    { record_id: 'beda-konteks', child_name: 'Septian Sugiharto', unit: 'RTQ', kelas: 'A', type: 'Setoran Buku', student_id: '' }
  ];
  assert.deepEqual(
    selectUnlinkedRows(profile, legacyAcademic).map(row => row.record_id),
    ['setoran-lama', 'absen-lama']
  );

  const legacyPhotoWithoutContext = {
    child_name: 'Septian Sugiharto',
    url: 'https://drive.google.com/file/d/legacy-photo',
    student_id: ''
  };
  assert.equal(selectUnlinkedRows(profile, [legacyPhotoWithoutContext]).length, 1);
  assert.equal(selectRows(profile, [
    { child_name: 'Septian Sugiharto', url: 'https://drive.google.com/file/d/legacy' }
  ], true).length, 0);
});

test('baris absensi bertipe kosong tidak dibangun sebagai master profil', () => {
  const profiles = buildProfiles([
    { child_name: 'Arthiara Nadeera Aura Rizky', unit: 'TPQ', kelas: 'C',
      type: '', attendance_type: 'murid', attendance_status: 'Hadir' }
  ]);
  assert.equal(profiles.length, 0);
});

test('backend hanya mengirim metadata konteks Wali untuk student_id yang lolos filter', () => {
  assert.match(backendSource, /res\.studentContexts\s*=\s*identityBuildLookupMapsV56\(ss\)\.studentContexts/);
  assert.match(backendSource, /var visibleStudentContexts\s*=\s*\{\}/);
  assert.match(backendSource, /state\.studentContexts\s*=\s*visibleStudentContexts/);
  assert.match(backendSource, /state\.studentContexts\s*=\s*\{\}/);
});

test('halaman profil benar-benar dimuat dan terhubung dari menu produksi', () => {
  assert.match(appSource, /window\.StudentProfileTools\s*\?\s*window\.StudentProfileTools\.normalizeName/);
  assert.ok(htmlSource.includes('id="student-profile-screen"'));
  assert.ok(htmlSource.includes('<script defer src="student-profile.js"></script>'));
  const profileScript = htmlSource.indexOf('<script defer src="student-profile.js"></script>');
  const appScript = htmlSource.indexOf('<script defer src="app.js"></script>');
  assert.ok(profileScript >= 0 && appScript > profileScript);
  assert.match(appSource, /function loadStudentProfileData\(\)/);
  assert.match(appSource, /buildProfiles\(records, linkedNames, studentIdentityContexts\)/);
  assert.match(appSource, /profile\.multiContext/);
  assert.match(appSource, /selectUnlinkedRows\(profile, records\)/);
  assert.match(appSource, /selectUnlinkedRows\(profile, recordsKeu\)/);
  assert.match(appSource, /selectUnlinkedRows\(profile, recordsFoto\)/);
  assert.match(appSource, /selectUnlinkedRows\(profile, recordsPencapaian\)/);
  assert.match(appSource, /Riwayat akademik lama belum tertaut/);
  assert.match(appSource, /Riwayat transaksi lama belum tertaut/);
  assert.match(appSource, /Media lama belum tertaut/);
  assert.match(appSource, /function renderStudentProfileDetail\(\)/);
  assert.match(appSource, /window\.openStudentProfile\s*=\s*function/);
  assert.match(appSource, /document\.getElementById\('open-profile'\)\.addEventListener/);
  assert.match(appSource, /document\.getElementById\('profile-refresh'\)\.addEventListener/);
});





test('Poin Cepat dan Profil Santri menghitung poin dari transaksi yang tertaut ke student_id yang sama', () => {
  const [profile] = buildProfiles([
    { child_name: 'Septian Sugiharto', unit: 'TPQ', kelas: 'A', type: '', student_id: 'SID_1' },
    { child_name: 'Septian Sugiharto', unit: 'TKQ', kelas: 'B', type: '', student_id: 'SID_1' }
  ], null, { SID_1: ['tpq|a', 'tkq|b'] });

  const rows = [
    { child_name: 'Septian Sugiharto', unit: 'TPQ', kelas: 'A', type: 'Poin', points: 5, student_id: 'SID_1' },
    { child_name: 'Septian Sugiharto', unit: 'TKQ', kelas: 'B', type: 'Poin', points: 3, student_id: 'SID_1' },
    { child_name: 'Septian Sugiharto', unit: 'RTQ', kelas: 'A', type: 'Poin', points: 100, student_id: 'SID_2' },
    { child_name: 'Septian Sugiharto', unit: 'TKQ', kelas: 'B', type: 'Poin', points: 20, student_id: '' }
  ];

  assert.equal(profile.multiContext, true);
  assert.equal(sumPoints(profile, rows), 8);
});

test('poin tanpa student_id hanya masuk total untuk profil tunggal yang tidak ambigu', () => {
  const [profile] = buildProfiles([
    { child_name: 'Bima Hasan', unit: 'TPQ', kelas: 'C', type: '' }
  ]);
  const rows = [
    { child_name: 'Bima Hasan', unit: 'TPQ', kelas: 'C', type: 'Poin', points: 7 },
    { child_name: 'Bima Hasan', unit: 'TKQ', kelas: 'B', type: 'Poin', points: 50 }
  ];
  assert.equal(sumPoints(profile, rows), 7);
});

test('Poin Cepat dan Profil Santri memakai reducer dan cakupan riwayat yang sama', () => {
  const quickStart = appSource.indexOf('function renderQpMuridBtn(name)');
  const quickEnd = appSource.indexOf('function toggleQpMurid(name)', quickStart);
  const profileStart = appSource.indexOf('function renderStudentProfileDetail()');
  const profileEnd = appSource.indexOf('window.openStudentProfile = function()', profileStart);
  const quickSource = appSource.slice(quickStart, quickEnd);
  const profileSource = appSource.slice(profileStart, profileEnd);

  assert.match(quickSource, /StudentProfileTools\.sumPoints\(qpProfile, records\)/);
  assert.doesNotMatch(quickSource, /computeStatsForChild\(name\)\.poin/);
  assert.match(profileSource, /StudentProfileTools\.sumPoints\(profile, records\)/);
  assert.match(appSource, /function ensureCompletePointHistory\(forceReload\)/);
  assert.match(appSource, /fetchAll:\s*true/);
  assert.match(appSource, /await ensureCompletePointHistory\(false\)/);
  assert.match(appSource, /pointHistoryComplete = !!fetchAll/);
});

test('semua halaman memakai native document scrolling, bukan nested scroll containers', () => {
  assert.ok(htmlSource.includes('html{min-height:100%;overflow-x:clip'));
  assert.ok(htmlSource.includes('body{min-height:100vh;min-height:100dvh;height:auto;overflow-x:clip'));
  assert.ok(htmlSource.includes('overflow-x:clip;\n  overflow-y:visible;'));
  assert.ok(htmlSource.includes('height:auto!important;\n  max-height:none!important;'));
  assert.ok(htmlSource.includes('overflow:visible!important;'));
  assert.match(htmlSource, /<section id="absen-screen" class="screen overflow-y-auto">/);
  assert.ok(htmlSource.includes('id="absen-murid-list"'));
});

test('service worker menggunakan cache baru dan memperbarui aset pada setiap kunjungan', () => {
  assert.ok(serviceWorkerSource.includes("mutabaah-v2.9-alhazyf-canonical"));
  assert.ok(serviceWorkerSource.includes("'./finance-integrity.js'"));
  assert.ok(serviceWorkerSource.includes("'./student-profile.js'"));
  assert.ok(htmlSource.includes("register('sw.js', { updateViaCache: 'none' })"));
  assert.ok(htmlSource.includes("return reg.update()"));
});
