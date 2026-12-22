'use strict';
// Every string Coaster shows: t('…'), tSec('…'), tn('…', '…', n) and data-i18n in the HTML. The
// English is the key, so this is also the list a translator works from.
//   node scripts/i18n-keys.cjs          what each language is missing, and what it no longer needs
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const NOT_OURS = new Set(['nostr-tools.js', 'qrcode-generator.js']);
const LIT = String.raw`('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")`;
const CALL = String.raw`(?<![\w$.])(?:(?:SidecarI18n|I18N|i18n)\.)?`;
const unquote = (lit) => new Function('return ' + lit)();
const codeOnly = (src) => src.split('\n').map((l) => (/^\s*(\/\/|\/\*|\*)/.test(l) ? '' : l)).join('\n');
const files = (ext) => fs.readdirSync(ROOT).filter((f) => f.endsWith(ext) && !NOT_OURS.has(f));

// { key, other?, simple, security, file }: `other` for a plural, `simple` when used without one too.
function allKeys() {
  const seen = new Map();
  const add = (key, more) => seen.set(key, { ...seen.get(key), key, ...more });
  for (const file of files('.js')) {
    const code = codeOnly(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    for (const m of code.matchAll(new RegExp(CALL + String.raw`(t|tSec)\(\s*` + LIT, 'g'))) add(unquote(m[2]), { file, simple: true, ...(m[1] === 'tSec' ? { security: true } : {}) });
    for (const m of code.matchAll(new RegExp(CALL + String.raw`tn\(\s*` + LIT + String.raw`\s*,\s*` + LIT, 'g'))) add(unquote(m[1]), { file, other: unquote(m[2]) });
  }
  for (const file of files('.html')) {
    for (const m of fs.readFileSync(path.join(ROOT, file), 'utf8').matchAll(/data-i18n(?:-[a-z-]+)?="([^"]*)"/g)) add(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'), { file, simple: true });
  }
  return [...seen.values()];
}
// Calls whose key is not written out, so no translator would ever see it.
function hiddenKeys() {
  return files('.js').filter((f) => f !== 'i18n.js').flatMap((file) => {
    const code = codeOnly(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    return [...code.matchAll(new RegExp(CALL + String.raw`(?:tn?|tSec)\(\s*([^'"\s)])`, 'g'))].map((m) => file + ': ' + code.slice(m.index, m.index + 60));
  });
}

// The plural forms a language needs. `many` in Spanish, French, Italian and Portuguese is for
// millions, and falls back to `other`; so does the Hebrew dual, which reads well enough with a digit.
const formsFor = (lang) => new Intl.PluralRules(lang).resolvedOptions().pluralCategories
  .filter((f) => f === 'other' || (/^(ar|pl|ru)$/.test(lang) ? true : f === 'one'));
const wanted = (lang, keys = allKeys()) => keys.flatMap((k) => [...(k.simple ? [k.key] : []), ...(k.other ? formsFor(lang).map((f) => k.key + '_' + f) : [])]);
const languages = () => fs.readdirSync(path.join(ROOT, 'locales')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
const read = (lang) => JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', lang + '.json'), 'utf8'));

module.exports = { allKeys, hiddenKeys, formsFor, wanted, languages, read };

if (require.main === module) {
  for (const lang of languages().filter((l) => l !== 'en-GB')) {
    const have = Object.keys(read(lang));
    const want = wanted(lang);
    const missing = want.filter((k) => !have.includes(k));
    const unused = have.filter((k) => !want.includes(k));
    console.log(lang, 'missing', missing.length, 'unused', unused.length);
    for (const k of missing.slice(0, 20)) console.log('  + ' + k);
    for (const k of unused.slice(0, 20)) console.log('  - ' + k);
  }
}
