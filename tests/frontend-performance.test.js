const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('docs/index.html', 'utf8');
const api = fs.readFileSync('docs/api.js', 'utf8');
const app = fs.readFileSync('docs/app.js', 'utf8');
const sw = fs.readFileSync('docs/sw.js', 'utf8');

test('skrip inti menggunakan defer dan tetap dieksekusi dalam urutan dependensi', () => {
  const expected = [
    'https://cdn.tailwindcss.com/3.4.17',
    'https://cdn.jsdelivr.net/npm/lucide@0.263.0/dist/umd/lucide.min.js',
    'api.js',
    'finance-integrity.js',
    'student-savings.js',
    'student-profile.js',
    'app.js'
  ];
  const positions = expected.map(src => {
    const tag = html.indexOf('<script defer src="' + src + '"></script>');
    assert.notEqual(tag, -1, 'skrip defer ditemukan: ' + src);
    return tag;
  });
  assert.deepEqual(positions, positions.slice().sort((a, b) => a - b));
});

test('pustaka grafik, konfeti, dan PDF tidak diunduh pada pemuatan awal', () => {
  assert.doesNotMatch(html, /<script[^>]+src=["'][^"']*(?:chart\.js|confetti\.browser|html2pdf\.bundle)/i);
  assert.match(api, /ensureChartLibrary/);
  assert.match(api, /ensureConfettiLibrary/);
  assert.match(api, /ensurePdfLibrary/);
});

test('koneksi awal dipersiapkan untuk CDN dan font eksternal', () => {
  for (const host of ['cdn.tailwindcss.com', 'cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com']) {
    assert.ok(html.includes('<link rel="preconnect" href="https://' + host + '"'), 'preconnect ditemukan: ' + host);
  }
});

test('grafik meminta Chart.js hanya saat fungsi grafik dipanggil', () => {
  const chartFunctions = ['renderWaliChart', 'renderGajiChart', 'renderKasChart'];
  for (const name of chartFunctions) {
    const start = app.indexOf('function ' + name + '(');
    assert.notEqual(start, -1, 'fungsi ditemukan: ' + name);
    const end = app.indexOf('\nfunction ', start + 1);
    const body = app.slice(start, end < 0 ? app.length : end);
    assert.match(body, /ensureChartLibrary\(\)/);
  }
  assert.match(app, /window\.renderTunggakanChart[\s\S]*?ensureChartLibrary\(\)/);
});

test('ekspor PDF dan efek konfeti tetap memakai loader saat dibutuhkan', () => {
  assert.match(app, /ensurePdfLibrary\(\)/);
  assert.match(api, /ensureConfettiLibrary\(\)/);
  assert.match(api, /loadExternalScriptOnce/);
});

test('cache PWA memakai versi baru untuk perubahan pemuatan aset', () => {
  assert.ok(sw.includes('mutabaah-v2.9-student-savings'));
  assert.ok(sw.includes('./student-savings.js'));
  // /mutabaah-v2\.9-student-savings/);
});
