const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('docs/index.html', 'utf8');
const app = fs.readFileSync('docs/app.js', 'utf8');

test('workspace guru menyediakan tiga tindakan harian utama', () => {
  assert.match(html, /id="teacher-workspace"/);
  assert.match(html, /id="teacher-action-setoran"/);
  assert.match(html, /id="teacher-action-absen"/);
  assert.match(html, /id="teacher-action-poin"/);
});

test('tindakan cepat menuju layar/fungsi yang sudah ada', () => {
  assert.match(app, /teacher-action-setoran'[\s\S]*?showScreen\('mutabaah-screen'\)/);
  assert.match(app, /teacher-action-absen'[\s\S]*?showScreen\('absen-screen'\)/);
  assert.match(app, /teacher-action-poin'[\s\S]*?fab-point/);
});

test('ruang kerja hanya ditampilkan untuk akun Guru', () => {
  assert.match(app, /teacher-workspace/);
  assert.match(app, /if \(role === 'guru'\)[\s\S]*?teacher-workspace/);
});


test('daftar absensi disegarkan setelah payload tiba saat layar absensi terbuka', () => {
  const handler = app.slice(app.indexOf('const handler = {'), app.indexOf('// Sinkronisasi khusus iuran'));
  assert.ok(handler.includes('dataReady = true;'));
  assert.ok(handler.includes("document.getElementById('absen-screen')"));
  assert.ok(handler.includes("absenScreen.classList.contains('active')"));
  assert.ok(handler.includes('updateAbsenLists();'));
});

test('daftar absensi hanya mengambil master santri dan mengabaikan baris absensi legacy', () => {
  const start = app.indexOf('function updateAbsenLists()');
  const end = app.indexOf("document.getElementById('absen-save')", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const list = app.slice(start, end);
  assert.ok(list.includes('attendance_type'));
  assert.ok(list.includes('attendance_status'));
  assert.ok(list.includes("String(r.unit || '').trim()"));
  assert.ok(list.includes("String(r.kelas || '').trim()"));
});

test('menu sheet berada di atas navigasi bawah dan tidak memotong pilihan pada viewport pendek', () => {
  const menuOverlayStart = html.lastIndexOf('#modal-menu-sheet {');
  const menuCardStart = html.lastIndexOf('#modal-menu-sheet .modal-card {');
  const menuContentStart = html.lastIndexOf('#menu-sheet-content {');
  assert.ok(menuOverlayStart >= 0, 'aturan lapisan menu ditemukan');
  assert.ok(menuCardStart > menuOverlayStart, 'aturan ukuran kartu menu ditemukan');
  assert.ok(menuContentStart > menuCardStart, 'aturan gulir isi menu ditemukan');

  const overlayCss = html.slice(menuOverlayStart, menuCardStart);
  const cardCss = html.slice(menuCardStart, menuContentStart);
  const contentCss = html.slice(menuContentStart, html.indexOf('}', menuContentStart) + 1);

  assert.match(overlayCss, /z-index:\s*10000\s*!important/);
  assert.match(cardCss, /max-height:\s*calc\(100dvh\s*-\s*24px\)/);
  assert.match(cardCss, /overflow:\s*hidden/);
  assert.match(contentCss, /overflow-y:\s*auto/);
  assert.match(contentCss, /max-height:\s*calc\(100dvh\s*-\s*136px\)/);
  assert.match(contentCss, /grid-template-columns:\s*repeat\(auto-fit/);
});
