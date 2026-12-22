'use strict';
// A vault written by Sidecar restores in Coaster, and the reverse. Runs the real crypto and
// keystore, and Sidecar's own export and import sheets, lifted from the commit in
// core-sources.json when a Sidecar checkout sits beside this one (or at SIDECAR_REPO).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const PIN = 'a long enough pin';
const PASS = 'vault password';
const NWC = 'nostr+walletconnect://' + 'b'.repeat(64) + '?relay=wss%3A%2F%2Frelay.example&secret=' + 'c'.repeat(64);

// One browser profile: its own storage, crypto and keystore.
async function device() {
  const area = () => {
    const data = {};
    return {
      get(keys, cb) {
        const ks = keys == null ? Object.keys(data) : typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
        const out = {};
        for (const k of ks) if (k in data) out[k] = structuredClone(data[k]);
        queueMicrotask(() => cb(out));
      },
      set(o, cb) { Object.assign(data, structuredClone(o)); queueMicrotask(() => cb && cb()); },
      remove(keys, cb) { for (const k of [].concat(keys)) delete data[k]; queueMicrotask(() => cb && cb()); },
    };
  };
  const ctx = {
    crypto: globalThis.crypto, TextEncoder, TextDecoder, btoa, atob, structuredClone, console,
    setTimeout, clearTimeout, URL, Blob, queueMicrotask,
    chrome: { storage: { local: area(), session: area() }, runtime: {} },
  };
  ctx.self = ctx.window = ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ['nostr-tools.js', 'crypto.js', 'keystore.js', 'vault.js']) vm.runInContext(read(f), ctx, { filename: f });
  // nostr-tools declares a top-level var; make sure the modules see it on the root.
  assert.ok(ctx.NostrTools && ctx.SidecarKeystore && ctx.AccountVault);
  await ctx.SidecarKeystore.initialize(PIN);
  return ctx;
}

async function withAccounts() {
  const d = await device();
  const KS = d.SidecarKeystore;
  const one = await KS.generateAccount('Nick');
  const two = await KS.generateAccount('Daisy');
  await KS.setNwc(one.pubkey, NWC);
  await KS.setProfile(two.pubkey, { name: 'Daisy', picture: 'https://example.com/d.png' });
  return { d, KS, one: one.pubkey, two: two.pubkey };
}

async function rows(d) {
  const KS = d.SidecarKeystore;
  const out = [];
  for (const a of (await KS.getState()).accounts) {
    out.push({
      pubkey: a.pubkey, npub: d.NostrTools.nip19.npubEncode(a.pubkey), name: a.name, picture: a.picture,
      nsec: d.NostrTools.nip19.nsecEncode(await KS.getPrivkey(a.pubkey)),
      nwc: (await KS.hasNwc(a.pubkey)) ? await KS.getNwc(a.pubkey) : null,
    });
  }
  return out;
}
const plain = (x) => JSON.parse(JSON.stringify(x));
const byKey = (list) => plain(list).sort((a, b) => (a.pubkey < b.pubkey ? -1 : 1));

test('a vault round-trips every key, name, avatar and wallet', async () => {
  const { d } = await withAccounts();
  const before = await rows(d);
  const file = plain(await d.AccountVault.seal(before, PASS));
  const fresh = await device();
  const r = await fresh.AccountVault.restore(await fresh.AccountVault.open(file, PASS), fresh.SidecarKeystore);
  assert.equal(r.added.length, 2);
  assert.deepEqual(byKey(await rows(fresh)), byKey(before));
});

test('the file shows no key, wallet or account in the clear', async () => {
  const { d } = await withAccounts();
  const list = await rows(d);
  const text = JSON.stringify(await d.AccountVault.seal(list, PASS));
  for (const a of list) for (const v of [a.nsec, a.npub, a.pubkey, a.name]) assert.ok(!text.includes(v));
  assert.ok(!text.includes('walletconnect'));
});

test('restoring leaves an account already here as it is', async () => {
  const { d, KS, one } = await withAccounts();
  const file = plain(await d.AccountVault.seal(await rows(d), PASS));
  await KS.clearNwc(one);
  await KS.renameAccount(one, 'Kept');
  const r = await d.AccountVault.restore(await d.AccountVault.open(file, PASS), KS);
  assert.equal(r.present.length, 2);
  assert.equal(r.added.length, 0);
  const a = (await KS.getState()).accounts.find((x) => x.pubkey === one);
  assert.equal(a.name, 'Kept');
  assert.equal(await KS.hasNwc(one), false);
});

test('a damaged key and a wallet that will not save are both reported', async () => {
  const { d } = await withAccounts();
  const list = await rows(d);
  const fresh = await device();
  const KS = fresh.SidecarKeystore;
  const flaky = { ...KS, setNwc: async () => { throw new Error('no'); } };
  const r = await fresh.AccountVault.restore([...list, { npub: 'npub-bad', nsec: 'nsec1broken' }, null], flaky);
  assert.equal(r.added.length, 2);
  assert.deepEqual(plain(r.failed), ['npub-bad', '']);
  assert.equal(r.walletFailed.length, 1);
});

test('refuses a wrong password, a newer vault, a file that is not one, and hostile work', async () => {
  const { d } = await withAccounts();
  const V = d.AccountVault;
  const file = plain(await V.seal(await rows(d), PASS));
  await assert.rejects(V.open(file, 'wrong password'), { code: 'cannot-open' });
  await assert.rejects(V.open({ ...file, version: 2 }, PASS), { code: 'too-new' });
  await assert.rejects(V.open({ ...file, kdf: { ...file.kdf, iterations: 1e12 } }, PASS), { code: 'not-a-vault' });
  for (const bad of [null, {}, [], { kdf: {} }]) await assert.rejects(V.open(bad, PASS), { code: 'not-a-vault' });
  await assert.rejects(V.seal([{ npub: 'x' }], PASS), { code: 'missing-key' });
  await assert.rejects(V.seal(await rows(d), 'short'), { code: 'weak-password' });
});

test('fields a newer Sidecar adds do not get in the way', async () => {
  const { d } = await withAccounts();
  const C = d.SidecarCrypto;
  const accounts = (await rows(d)).map((a) => ({ ...a, later: { x: 1 } }));
  const kdf = C.newKdf();
  const sealed = await C.encryptString(await C.deriveKey(PASS, kdf), JSON.stringify({ version: 1, settings: { theme: 'x' }, accounts }));
  assert.equal((await d.AccountVault.open(plain({ version: 1, kdf, ...sealed, extra: true }), PASS)).length, 2);
});

// ---- against Sidecar's own code ----
const SIDECAR = process.env.SIDECAR_REPO || path.join(ROOT, '..', 'sidecar');
let panel = null;
try {
  const { commit } = JSON.parse(read('core-sources.json'));
  panel = execFileSync('git', ['-C', SIDECAR, 'show', commit + ':sidepanel.js'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
} catch (_) {}
const skip = panel ? false : 'no Sidecar checkout with the recorded commit';

function lift(name) {
  const at = panel.indexOf('\n  function ' + name + '(');
  assert.ok(at !== -1, name + ' is gone from Sidecar');
  return panel.slice(at, panel.indexOf('\n  }\n', at) + 5);
}

// Opens one of Sidecar's sheets with a stand-in for the page, fills in its password
// boxes and presses its main button. Resolves with the toast, or rejects with the error.
async function runSheet(d, name, arg) {
  const KS = d.SidecarKeystore;
  const inputs = [];
  let main, err, done, saved = null;
  const finished = new Promise((res) => { done = res; });
  const page = {
    window: d, URL: { createObjectURL: (b) => { saved = b; return 'blob:x'; }, revokeObjectURL() {} },
    document: { createElement: () => ({ click() {} }) },
    Blob, JSON, Date, Error, Array, setTimeout: (fn) => { fn(); },
    t: (s) => s, tSec: (s) => s, tn: (one, other, n) => (n === 1 ? one : other).replace('{{count}}', n),
    I18N: { fmtNum: String },
    state: { accounts: (await KS.getState()).accounts.map((a) => ({ ...a, npub: d.NostrTools.nip19.npubEncode(a.pubkey) })) },
    h: (tag, props) => {
      const el = { ...props, focus() {}, addEventListener(_, fn) { this.press = fn; } };
      if (tag === 'input') inputs.push(el);
      if (props.className === 'primary') main = el;
      if (props.className === 'error') err = el;
      return el;
    },
    openModal: (fn) => fn({ append() {} }), closeModal() {}, refresh: async () => {},
    toast: (msg) => done(msg),
    call: async (m) => {
      switch (m.type) {
        case 'SIDECAR_REVEAL_NSEC': return { nsec: d.NostrTools.nip19.nsecEncode(await KS.getPrivkey(m.pubkey)) };
        case 'SIDECAR_HAS_NWC': return { has: await KS.hasNwc(m.pubkey) };
        case 'SIDECAR_REVEAL_NWC': return { connection: await KS.getNwc(m.pubkey) };
        case 'SIDECAR_ADD_ACCOUNT': return KS.importSecret(m.secret, m.name);
        case 'SIDECAR_SET_PROFILE': return KS.setProfile(m.pubkey, { name: m.name, picture: m.picture });
        case 'SIDECAR_SET_NWC': return KS.setNwc(m.pubkey, m.connection);
        default: throw new Error('unexpected ' + m.type);
      }
    },
  };
  vm.createContext(page);
  vm.runInContext(lift(name) + '\n;globalThis.go = ' + name + ';', page);
  page.go(arg);
  for (const i of inputs) i.value = PASS;
  await main.press();
  assert.equal(err.textContent, '', name + ' failed: ' + err.textContent);
  return { toast: await finished, file: saved && JSON.parse(await saved.text()) };
}

test("Sidecar's export restores in Coaster", { skip }, async () => {
  const { d } = await withAccounts();
  const { file } = await runSheet(d, 'encryptVaultModal', PIN);
  const fresh = await device();
  const r = await fresh.AccountVault.restore(await fresh.AccountVault.open(file, PASS), fresh.SidecarKeystore);
  assert.equal(r.added.length, 2);
  assert.equal(r.failed.length + r.walletFailed.length, 0);
  assert.deepEqual(byKey(await rows(fresh)), byKey(await rows(d)));
});

test("Coaster's export restores in Sidecar", { skip }, async () => {
  const { d } = await withAccounts();
  const file = plain(await d.AccountVault.seal(await rows(d), PASS));
  const fresh = await device();
  const { toast } = await runSheet(fresh, 'importVaultModal', file);
  assert.equal(toast, 'Imported 2 accounts');
  assert.deepEqual(byKey(await rows(fresh)), byKey(await rows(d)));
});
