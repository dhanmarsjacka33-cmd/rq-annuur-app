const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');
const tpq = fs.readFileSync(path.join(__dirname, '../docs/tpq-grades.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '../docs/app.js'), 'utf8');

const reportStart = html.indexOf('<section id="report-screen"');
const reportEnd = html.indexOf('</section>', reportStart);
assert.ok(reportStart >= 0 && reportEnd > reportStart, 'Laporan screen must exist');
const reportScreen = html.slice(reportStart, reportEnd);

assert.ok(reportScreen.includes('id="report-date-range"'), 'Legacy report date filters must remain visible');
assert.ok(reportScreen.includes('id="generate-report-btn"'), 'Legacy report button must remain');
assert.ok(reportScreen.includes('id="raport-cetak"'), 'Legacy report output must remain');
assert.ok(reportScreen.includes('id="tpq-academic-report-panel"'), 'Academic TPQ report must have its own panel');
assert.ok(reportScreen.includes('id="tpq-academic-student"'), 'Academic TPQ report must use a separate student selector');
assert.ok(reportScreen.includes('id="generate-tpq-report-btn"'), 'Academic TPQ report must use a separate display button');
assert.ok(reportScreen.includes('id="tpq-raport-cetak"'), 'Academic TPQ PDF must have its own print target');
assert.ok(!reportScreen.includes('id="raport-tpq-output"'), 'Academic output must not be nested inside the legacy report');

assert.ok(app.includes("getElementById('generate-report-btn').addEventListener('click'"), 'Original report handler must remain in app.js');
assert.ok(tpq.includes("byId('generate-tpq-report-btn')"), 'TPQ module must bind only its own report button');
assert.ok(tpq.includes("byId('download-tpq-report-btn')"), 'TPQ module must bind its own PDF button');
assert.ok(!tpq.includes("byId('generate-report-btn')"), 'TPQ module must not intercept the legacy report button');
assert.ok(!tpq.includes('stopImmediatePropagation'), 'TPQ module must not suppress legacy report events');
assert.ok(!tpq.includes('report-date-range'), 'TPQ module must not hide legacy date filters');
assert.ok(!tpq.includes('setReportMode'), 'Old shared report mode must be removed');

console.log('TPQ report separation tests passed.');
