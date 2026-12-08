(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RQUtils = api;
})(typeof window !== 'undefined' ? window : globalThis, function() {
  function normalizeName(str) {
    if (!str) return '';
    let value = String(str).normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
      .toLowerCase()
      .replace(/[\p{P}\p{S}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const words = value ? value.split(' ') : [];
    if (words[0] === 'm') words[0] = 'muhammad';
    return words.map(function(word) {
      return word.charAt(0).toUpperCase() + word.slice(1);
    }).join(' ');
  }
  return { normalizeName: normalizeName };
});
