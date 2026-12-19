const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const frontend = require('../docs/tpq-grades.js');
const backendSource = fs.readFileSync(path.join(__dirname, '../backend/TPQGrades.gs'), 'utf8');
const helperMatch = backendSource.match(/function tpqGradeLetterFromNumber_\([\s\S]*?\n\}/);
assert.ok(helperMatch, 'Backend conversion helper must exist');

const backendContext = {};
vm.runInNewContext(helperMatch[0] + '\nthis.convert = tpqGradeLetterFromNumber_;', backendContext);
const backendConvert = backendContext.convert;

const cases = [
  [100, 'A'], [90, 'A'], [89.99, 'B'], [70, 'B'],
  [69.99, 'C'], [50, 'C'], [49.99, 'D'], [0, 'D']
];
for (const [score, expected] of cases) {
  assert.equal(frontend.toLetter(score), expected, 'frontend conversion for ' + score);
  assert.equal(backendConvert(score), expected, 'backend conversion for ' + score);
}

for (const invalid of [-1, 100.01, 'abc', null, undefined, '']) {
  assert.equal(frontend.toLetter(invalid), '', 'frontend rejects ' + String(invalid));
  assert.equal(backendConvert(invalid), '', 'backend rejects ' + String(invalid));
}

assert.equal(frontend.subjects.length, 11, 'TPQ must have exactly 11 subjects');
assert.equal(frontend.subjects.filter(subject => subject.group === 'Materi Dasar').length, 8);
assert.equal(frontend.subjects.filter(subject => subject.group === 'Hafalan').length, 3);
assert.deepEqual(frontend.subjects.map(subject => subject.label), [
  'Aqidah', 'Fiqih', 'Siroh', 'Doa & Adab Harian', 'Bahasa Arab',
  'Tahsinul Kitabah', "Tahsinul Qur'an", 'Tahsinul Ibadah',
  'Doa Harian', "Al-Qur'an", 'Hadits'
]);

console.log('TPQ grade conversion and subject catalog tests passed.');
