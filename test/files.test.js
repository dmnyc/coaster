'use strict';
// Every file a page, the worker or the manifest names exists, and Firefox loads the worker's
// files in the order Chrome does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const manifest = JSON.parse(read('manifest.json'));

test('Firefox and Chrome load the same worker files in the same order', () => {
  const list = [];
  const { runInNewContext } = require('node:vm');
  try { runInNewContext(read('background.js'), { importScripts: (...f) => { list.push(...f); throw new Error('enough'); } }); } catch (_) {}
  assert.ok(list.length > 10);
  assert.deepEqual(manifest.background.scripts, [...list, 'background.js']);
});

test('no page or manifest names a missing file', () => {
  const named = [...manifest.background.scripts, ...manifest.content_scripts.flatMap((c) => c.js), ...Object.values(manifest.icons)];
  for (const page of fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'))) {
    named.push(page, ...[...read(page).matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]));
  }
  named.push(...[...read('style.css').matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]));
  assert.deepEqual(named.filter((f) => f !== 'version.js' /* written by scripts/ */ && !fs.existsSync(path.join(ROOT, f))), []);
});

// Chrome puts short_name above the side panel when there is one, in place of the whole name.
test('the panel is headed by the whole name', () => {
  const manifest = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'manifest.json'), 'utf8'));
  const { extName } = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '_locales', 'en', 'messages.json'), 'utf8'));
  assert.equal(manifest.short_name, undefined);
  assert.equal(manifest.name, '__MSG_extName__');
  assert.equal(extName.message, 'Coaster | A Simple Nostr Signer');
});
