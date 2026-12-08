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
