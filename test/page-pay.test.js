'use strict';
// What the page's card is told when a payment ends badly, above all when nobody knows how it ended.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup(payInvoiceCore) {
  const told = [];
  const fill = (s, p) => s.replace(/\{\{(\w+)\}\}/g, (_, k) => p[k]);
  const ctx = vm.createContext({
    Set, Date, String, Error,
    SidecarI18n: { t: fill, tSec: fill, ready: Promise.resolve(), fmtNum: String, dir: 'ltr' },
    sget: async () => ({}), getSiteAccount: async () => 'me', isInvoicesDisabled: async () => false,
    KS: { hasAccount: async () => true, hasNwc: async () => true, ensureLoaded: async () => {} },
    PERMS: { getLevel: async () => 'ask' },
    chrome: { runtime: {}, tabs: { sendMessage: (_, m) => told.push(m) } },
    payInvoiceCore,
  });
  ctx.self = ctx;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'page-pay.js'), 'utf8'), ctx);
  return { pay: () => ctx.CoasterPagePay.pay('one.test', 'LNBC1X', 7, 1, {}), told };
}
const fails = (error, sent = true) => setup(async (_i, _h, _p, _m, _w, opts) => { if (sent) opts.onSending(); throw Object.assign(new Error('x'), error); });

test('no answer after sending: says so, and offers no second try', async () => {
  const s = fails({ message: 'The wallet did not respond' });
  await s.pay();
  assert.deepEqual(s.told.map((m) => m.step), ['sending', 'failed']);
  assert.match(s.told[1].text, /may have gone through/);
  assert.ok(!s.told[1].again);
});
test('a refusal, a dead relay, or a failure before sending can be tried again', async () => {
  for (const s of [fails({ walletDenied: true, message: 'No route' }), fails({ relayDown: true }), fails({}, false)]) {
    await s.pay();
    assert.equal(s.told.at(-1).again, true);
  }
});
test('one invoice is sent once, however often it is pressed', async () => {
  let calls = 0;
  const s = setup(async () => { calls++; await new Promise((r) => setTimeout(r, 20)); return { preimage: 'ab' }; });
  await Promise.all([s.pay(), s.pay()]);
  assert.equal(calls, 1);
  assert.deepEqual(s.told.map((m) => m.step), ['paid']);
});
