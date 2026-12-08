const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeName } = require('../docs/rq-utils.js');

test('normalisasi menyamakan tanda baca dan tanda hubung sebagai spasi', () => {
  assert.equal(normalizeName('Abdur-Rahman'), 'Abdur Rahman');
  assert.equal(normalizeName('Abdur   Rahman'), 'Abdur Rahman');
});

test('normalisasi mempertahankan aturan singkatan M menjadi Muhammad', () => {
  assert.equal(normalizeName('M. Alesha'), 'Muhammad Alesha');
});

test('normalisasi menghapus karakter zero-width dan aksen Unicode', () => {
  assert.equal(normalizeName('José\u200B Putra'), 'Jose Putra');
});

test('Muhammad dan Mohammad tidak digabung', () => {
  assert.notEqual(normalizeName('Muhammad Ali'), normalizeName('Mohammad Ali'));
});
