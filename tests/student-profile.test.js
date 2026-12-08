const fs = require('node:fs');
const appSource = fs.readFileSync('docs/app.js', 'utf8');
const htmlSource = fs.readFileSync('docs/index.html', 'utf8');
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildProfiles, selectRows, normalizeName } = require('../docs/student-profile.js');

test('normalisasi nama menangani tanda baca, aksen, dan awalan M.', () => {
  assert.equal(normalizeName('M. Fúlan'), 'muhammad fulan');
  assert.equal(normalizeName('Muhammad   Fulan'), 'muhammad fulan');
});

test('nama sama di kelas berbeda tidak digabung dengan riwayat tanpa student_id', () => {
  const profiles = buildProfiles([
    { child_name: 'Alya Putri', unit: 'TPQ', kelas: 'A', type: '' },
    { child_name: 'Alya Putri', unit: 'TPQ', kelas: 'B', type: '' }
  ]);
  assert.equal(profiles.length, 2);
  assert.ok(profiles.every(profile => profile.legacyLinkAmbiguous));
  const legacyRecord = { child_name: 'Alya Putri', unit: 'TPQ', kelas: 'A', type: 'Setoran Jilid' };
  assert.equal(selectRows(profiles[0], [legacyRecord]).length, 0);
  assert.equal(selectRows(profiles[1], [legacyRecord]).length, 0);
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

test('halaman profil benar-benar dimuat dan terhubung dari menu produksi', () => {
  assert.match(appSource, /window\.StudentProfileTools\s*\?\s*window\.StudentProfileTools\.normalizeName/);
  assert.ok(htmlSource.includes('id="student-profile-screen"'));
  assert.ok(htmlSource.includes('<script src="student-profile.js"></script>'));
  const profileScript = htmlSource.indexOf('<script src="student-profile.js"></script>');
  const appScript = htmlSource.indexOf('<script src="app.js"></script>');
  assert.ok(profileScript >= 0 && appScript > profileScript);
  assert.match(appSource, /function loadStudentProfileData\(\)/);
  assert.match(appSource, /function renderStudentProfileDetail\(\)/);
  assert.match(appSource, /window\.openStudentProfile\s*=\s*function/);
  assert.match(appSource, /document\.getElementById\('open-profile'\)\.addEventListener/);
  assert.match(appSource, /document\.getElementById\('profile-refresh'\)\.addEventListener/);
});


test('dashboard memiliki viewport scroll mandiri untuk layar sentuh', () => {
  assert.match(htmlSource, /#dashboard-screen\\.screen\\.active\\s*\\{/);
  assert.match(htmlSource, /#dashboard-screen\\.screen\\.active\\s*\\{[^}]*height:100vh;[^}]*height:100dvh;/s);
  assert.match(htmlSource, /#dashboard-screen\\.screen\\.active\\s*\\{[^}]*overflow-y:auto;/s);
  assert.match(htmlSource, /#dashboard-screen\\.screen\\.active\\s*\\{[^}]*-webkit-overflow-scrolling:touch;/s);
  assert.match(htmlSource, /#dashboard-screen\\.screen\\.active\\s*\\{[^}]*touch-action:pan-y;/s);
  assert.match(htmlSource, /#dashboard-screen\\.screen\\.active\\s*\\{[^}]*safe-area-inset-bottom/s);
});


test('semua halaman aktif termasuk absensi murid memiliki area scroll sentuh', () => {
  const rule = htmlSource.match(/\\.screen\\.active\\s*\\{([^}]+)\\}/);
  assert.ok(rule, 'aturan .screen.active harus tersedia');
  assert.match(rule[1], /height:calc\\(100vh - 36px\\)/);
  assert.match(rule[1], /height:calc\\(100dvh - 36px\\)/);
  assert.match(rule[1], /min-height:0/);
  assert.match(rule[1], /overflow-y:auto/);
  assert.match(rule[1], /-webkit-overflow-scrolling:touch/);
  assert.match(rule[1], /touch-action:pan-y/);
  assert.match(htmlSource, /<section id="absen-screen" class="screen overflow-y-auto">/);
  assert.match(htmlSource, /id="absen-murid-list"/);
});
