'use strict';
// Every language has every string Coaster shows, and nothing it no longer does. A string added in
// English fails here until it is translated: see scripts/i18n-keys.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { allKeys, hiddenKeys, wanted, languages, read } = require('../scripts/i18n-keys.cjs');

const ROOT = path.join(__dirname, '..');
const keys = allKeys();
const translated = languages().filter((l) => l !== 'en-GB');
const slots = (s) => (s.match(/\{\{\w+\}\}/g) || []).sort().join(' ');

test('a file for every language in the list, and no others', () => {
  const src = fs.readFileSync(path.join(ROOT, 'i18n.js'), 'utf8');
  const listed = [...src.slice(src.indexOf('const LANGUAGES'), src.indexOf('];')).matchAll(/code: '([^']+)'/g)].map((m) => m[1]);
  assert.equal(listed.length, 23);
  assert.deepEqual(languages().sort(), listed.filter((l) => l !== 'en').sort());
});

test('every string can be found by a translator', () => assert.deepEqual(hiddenKeys(), []));

for (const lang of translated) {
  test(lang + ' is complete', () => {
    const have = read(lang);
    assert.deepEqual(wanted(lang, keys).filter((k) => !have[k]), [], 'missing');
    assert.deepEqual(Object.keys(have).filter((k) => !wanted(lang, keys).includes(k)), [], 'no longer used');
  });
}

test('names and amounts are where they belong, and nothing is markup', () => {
  const plural = new Map(keys.filter((k) => k.other).map((k) => [k.key, k.other]));
  for (const lang of languages()) {
    for (const [key, text] of Object.entries(read(lang))) {
      const m = /^(.*)_(zero|one|two|few|many|other)$/s.exec(key);
      const english = m && plural.has(m[1]) ? plural.get(m[1]) : key;
      // "One account" and "two accounts" may spell the number out.
      const [want, got] = m && /zero|one|two/.test(m[2]) ? [english, text].map((s) => slots(s.replace('{{count}}', ''))) : [slots(english), slots(text)];
      assert.equal(got, want, lang + ': ' + key);
      assert.doesNotMatch(text, /<[a-z/]|&[a-z]+;/i, lang + ': ' + key);
      // This is Coaster. Sidecar is named only where the English names it.
      if (!/Sidecar/.test(english)) assert.doesNotMatch(text, /Sidecar/, lang + ': ' + key);
    }
  }
});

test('the store listing fits, in every language the stores take', () => {
  const dirs = fs.readdirSync(path.join(ROOT, '_locales')).filter((d) => !d.startsWith('.')); // Finder leaves files behind
  assert.equal(dirs.length, 21); // Chrome has no Urdu, and en-GB reads the English
  for (const d of dirs) {
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, '_locales', d, 'messages.json'), 'utf8'));
    assert.ok(m.extName.message.startsWith('Coaster | ') && [...m.extName.message].length <= 75, d);
    assert.ok(m.extDescription.message && [...m.extDescription.message].length <= 132, d);
    assert.ok(m.actionTitle.message.includes('Coaster'), d);
  }
});
