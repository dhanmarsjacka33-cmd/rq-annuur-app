const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('docs/index.html', 'utf8');
const app = fs.readFileSync('docs/app.js', 'utf8');
const sw = fs.readFileSync('docs/sw.js', 'utf8');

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
  const menuCssStart = html.lastIndexOf('/* Menu overlay:');
  assert.ok(menuCssStart >= 0, 'blok CSS menu overlay ditemukan');
  const menuCss = html.slice(menuCssStart, html.indexOf('</style>', menuCssStart));

  const overlayCss = menuCss.match(/#modal-menu-sheet\s*\{([^}]*)\}/);
  const cardCss = menuCss.match(/#modal-menu-sheet\s+\.modal-card\s*\{([^}]*)\}/);
  const contentCss = menuCss.match(/#menu-sheet-content\s*\{([^}]*)\}/);

  assert.ok(overlayCss, 'aturan lapisan menu ditemukan');
  assert.ok(cardCss, 'aturan batas tinggi kartu menu ditemukan');
  assert.ok(contentCss, 'aturan area gulir isi menu ditemukan');
  assert.match(overlayCss[1], /z-index:\s*10000\s*!important/);
  assert.match(cardCss[1], /max-height:\s*calc\(100dvh\s*-\s*24px\)/);
  assert.match(cardCss[1], /overflow:\s*hidden/);
  assert.match(contentCss[1], /overflow-y:\s*auto/);
  assert.match(contentCss[1], /max-height:\s*calc\(100dvh\s*-\s*136px\)/);
  assert.match(contentCss[1], /grid-template-columns:\s*repeat\(auto-fit/);
});


test('shared modal dialogs remain above bottom navigation and scroll when content is tall', () => {
  const layoutStart = html.lastIndexOf('/* Tata letak lintas layar:');
  assert.ok(layoutStart >= 0, 'aturan layout lintas layar ditemukan');
  const layoutCss = html.slice(layoutStart, html.indexOf('</style>', layoutStart));

  const modalCss = layoutCss.match(/\.modal-scroll\s*\{([^}]*)\}/);
  const cardCss = layoutCss.match(/\.modal-scroll\s+\.modal-card\s*\{([^}]*)\}/);
  assert.ok(modalCss, 'aturan lapisan dan gulir dialog ditemukan');
  assert.ok(cardCss, 'aturan tinggi dan gulir kartu dialog ditemukan');
  assert.match(modalCss[1], /z-index:\s*10050\s*!important/);
  assert.match(modalCss[1], /overflow-y:\s*auto/);
  assert.match(modalCss[1], /overscroll-behavior:\s*contain/);
  assert.match(cardCss[1], /max-height:\s*calc\(100dvh\s*-\s*24px\)\s*!important/);
  assert.match(cardCss[1], /overflow-y:\s*auto/);
});

test('halaman panjang tetap dapat digulir dan memberi ruang di bawah tombol terakhir', () => {
  const layoutStart = html.lastIndexOf('/* Tata letak lintas layar:');
  const layoutCss = html.slice(layoutStart, html.indexOf('</style>', layoutStart));
  const screenCss = layoutCss.match(/\.screen\.active\s*\{([^}]*)\}/);
  assert.ok(screenCss, 'aturan layar aktif ditemukan');
  assert.match(screenCss[1], /height:\s*auto\s*!important/);
  assert.match(screenCss[1], /overflow:\s*visible\s*!important/);
  assert.match(screenCss[1], /padding-bottom:\s*max\(120px/);
  assert.match(layoutCss, /@media \(max-height:\s*560px\)/);
  assert.match(layoutCss, /padding-bottom:\s*max\(136px/);
});

test('service worker mengganti cache agar perbaikan tampilan tidak tertahan cache lama', () => {
  assert.match(sw, /mutabaah-v2.9-student-savings/);
  assert.ok(sw.includes('./student-savings.js'));
});
