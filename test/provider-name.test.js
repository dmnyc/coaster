'use strict';

// window.nostr says which signer it is, so a site can name Coaster at sign-in. The marker on
// window.webln is not enough: another wallet may hold that one while Coaster signs.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'nostr-provider.js'), 'utf8');

function page(extra) {
  const win = {
    postMessage() {},
    addEventListener() {},
    dispatchEvent() { return true; },
    ...extra,
  };
  const ctx = vm.createContext({
    window: win,
    document: { addEventListener() {}, querySelector() { return null; } },
    Event: class { constructor(type) { this.type = type; } },
    CustomEvent: class { constructor(type) { this.type = type; } },
    setTimeout, clearTimeout,
  });
  vm.runInContext(src, ctx);
  return win;
}

test('window.nostr says it is Coaster', () => {
  const win = page();
  assert.equal(win.nostr.isCoaster, true);
  assert.equal(win.webln.isCoaster, true);
  assert.ok(!Object.keys(win.nostr).includes('isCoaster'), 'a walk over the methods does not see it');
});

test('window.nostr says so even when another wallet holds window.webln', () => {
  const wallet = { enable() {} };
  const win = page({ webln: wallet });
  assert.equal(win.webln, wallet, 'the other wallet keeps its place');
  assert.equal(win.nostr.isCoaster, true);
});
