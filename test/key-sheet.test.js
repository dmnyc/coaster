'use strict';
// The page a key is backed up on: a PDF that is put together right, with one key on it and no other.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const self = { Blob, Intl };
self.self = self.window = self;
vm.createContext(self);
for (const f of ['qrcode-generator.js', 'key-sheet.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), self);
const { build, paperFor } = self.CoasterKeySheet;
const nsec = 'nsec1' + 'q'.repeat(58);
const ncryptsec = 'ncryptsec1' + 'qpzry9x8'.repeat(19);
const npub = 'npub1' + 'p'.repeat(58);
const read = (o) => build({ npub, name: 'Edith', ...o }).text();
const words = (pdf) => [...pdf.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[1].replace(/\\(.)/g, '$1'));

test('every part of the file is where its table says', async () => {
  for (const o of [{ key: nsec }, { key: ncryptsec, locked: true, paper: 'a4' }]) {
    const pdf = await read(o);
    assert.match(pdf, /^[\x0A\x20-\x7E]*$/);
    const table = Number(pdf.match(/startxref\n(\d+)\n%%EOF\n$/)[1]);
    const places = [...pdf.slice(table).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    assert.equal(places.length, 9);
    places.forEach((at, i) => assert.ok(pdf.startsWith(`${i + 1} 0 obj\n`, at)));
    const [, length, page] = pdf.match(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/);
    assert.equal(page.length, Number(length));
    assert.doesNotMatch(page, /NaN|undefined|Infinity/);
    assert.ok(pdf.includes(o.paper ? '[0 0 595 842]' : '[0 0 612 792]'));
  }
});

test('the plain key is on one line, and the encrypted one in lines that follow each other', async () => {
  assert.ok(words(await read({ key: nsec })).includes(nsec));
  const locked = words(await read({ key: ncryptsec, locked: true }));
  const at = locked.findIndex((w) => w.startsWith('ncryptsec1'));
  assert.equal(locked.slice(at, at + 3).join(''), ncryptsec);
  assert.ok(!locked.some((w) => w.includes('nsec1')));
});

test('a key of the other kind is refused', () => {
  assert.throws(() => build({ key: nsec, locked: true, npub }));
  assert.throws(() => build({ key: ncryptsec, npub }));
  assert.throws(() => build({ key: '', npub }));
});

test('a name cannot add to the page, and one with no Latin letters leaves no gap', async () => {
  const name = 'Zoë (x)\\) Tj ET\nBT nsec1fake ' + 'W'.repeat(200);
  const shown = words(await read({ key: nsec, name })).find((w) => w.startsWith('Zoe'));
  assert.equal(shown, 'Zoe (x)\\) Tj ET BT nsec1fake WWW');
  const count = async (n) => words(await read({ key: nsec, name: n })).length;
  assert.equal(await count('山田 🎲'), await count('Edith') - 1);
});

test('the paper is the one in the tray', () => {
  assert.deepEqual(['en-US', 'es-MX', 'en-GB', 'de', 'not a language'].map(paperFor), ['letter', 'letter', 'a4', 'a4', 'a4']);
});
