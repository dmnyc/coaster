'use strict';
// Two choices about your wallet that have to hold: which wallet connections a trusted site may
// read, and which account a site's payments come from. From Sidecar's own test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { startWithSites, sleep, SK, PIN } = require('./helpers/sites.js');
const { pretendWallet, invoice } = require('./helpers/wallet.js');

// Sealed outside Coaster, as a backup on the relays is.
function sealToSelf(text) {
  const ctx = vm.createContext({ crypto: globalThis.crypto, TextEncoder, TextDecoder, console, URL, setTimeout, clearTimeout, queueMicrotask });
  ctx.self = ctx; ctx.window = ctx; ctx.globalThis = ctx;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'nostr-tools.js'), 'utf8'), ctx);
  ctx.__in = JSON.stringify({ sk: SK.me, text });
  return vm.runInContext(`(() => { const { sk, text } = JSON.parse(__in); const b = Uint8Array.from(sk.match(/../g).map((h) => parseInt(h, 16)));
    return NostrTools.nip44.v2.encrypt(text, NostrTools.nip44.v2.utils.getConversationKey(b, NostrTools.getPublicKey(b))); })()`, ctx);
}

test('a trusted site that encrypts a wallet of its own still asks to read yours', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  const real = 'nostr+walletconnect://' + 'd'.repeat(64) + '?relay=wss%3A%2F%2Frelay.example&secret=' + 'e'.repeat(64);
  const theirs = 'nostr+walletconnect://' + 'f'.repeat(64) + '?relay=wss%3A%2F%2Frelay.example&secret=' + '9'.repeat(64);
  const page = await x.openPage('https://one.test/');
  await x.front();
  await x.signIn(page);
  await x.gone();
  await x.ok({ type: 'COASTER_SET_LEVEL', host: 'one.test', pubkey: x.me, level: 'trusted' });
  const none = async () => assert.equal((await x.ok({ type: 'COASTER_GET_PENDING' })).head, null, 'a card nobody expected');
  const me = JSON.stringify(x.me);
  const read = (ct) => x.ask(page, `window.nostr.nip44.decrypt(${me}, ${JSON.stringify(ct)})`);

  const sealed = await (await x.ask(page, `window.nostr.nip44.encrypt(${me}, ${JSON.stringify(theirs)})`))();
  assert.ok(sealed.ok, 'a trusted site encrypts without a card');
  const backup = sealToSelf(real);

  const first = await read(backup);
  await x.card();
  assert.equal(await page.evaluate('window.__r'), null, 'the page had an answer before anyone pressed anything');
  await x.press('Reject');
  const refused = await first();
  assert.ok(refused.error, 'refused');
  assert.equal(JSON.stringify(refused).includes('e'.repeat(64)), false);
  await x.gone();

  // The text it supplied itself comes back without a card.
  assert.equal((await (await read(sealed.ok))()).ok, theirs);
  await none();

  // One Allow, and it reads your wallets from then on.
  const second = await read(backup);
  await x.press('Allow');
  assert.equal((await second()).ok, real);
  assert.equal((await (await read(backup))()).ok, real);
  await none();
  assert.deepEqual(x.errors, []);
});

test('“use this account for all further payments” holds, and a one-time pick does not', { timeout: 90000 }, async (t) => {
  const mine = pretendWallet('0a'.repeat(32)); const other = pretendWallet('0b'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (e, r) => { mine.onEvent(e, r); other.onEvent(e, r); } } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: mine.connection(x.relay.url, '0c'.repeat(32)) });
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.bea, connection: other.connection(x.relay.url, '0d'.repeat(32)) });
  await x.reload();
  const page = await x.openPage('https://one.test/');
  await x.front();
  await x.signIn(page);
  await x.gone();
  const site = () => x.worker(`getSiteAccount('one.test')`);
  assert.equal(await site(), x.me);

  const pay = async (sats, { pick, keep } = {}) => {
    const answer = await x.ask(page, `window.webln.enable().then(() => window.webln.sendPayment('${invoice(sats)}'))`);
    await x.waitFor(`document.querySelector('#approval .amount') && document.querySelector('#approval .amount').innerText.includes('${sats}')`);
    if (pick) {
      await x.evaluate(`document.querySelector('#approval button.account-line').click()`);
      await x.evaluate(`[...document.querySelectorAll('#approval .menu .option')].find((b) => b.textContent.includes('${pick}')).click()`);
      const box = `[...document.querySelectorAll('#approval .check')].find((c) => /all further payments/.test(c.textContent))`;
      await x.waitFor(`!${box}.hidden`);
      if (keep) await x.evaluate(`${box}.querySelector('input').click()`);
    }
    await x.press('Pay ' + sats + ' sats');
    const r = await answer(20000);
    assert.ok(r.ok, JSON.stringify(r));
    await x.gone();
    await sleep(600); // what is written after the page has its answer
  };

  await pay(10, { pick: 'Bea' });
  assert.deepEqual([mine.paid.length, other.paid.length], [0, 1], 'the one-time pick paid from the account picked');
  assert.equal(await site(), x.me, 'and left the site where it was');
  await pay(11, { pick: 'Bea', keep: true });
  assert.deepEqual([mine.paid.length, other.paid.length], [0, 2]);
  assert.equal(await site(), x.bea, 'the choice for all further payments was undone');
  await pay(12);
  assert.deepEqual([mine.paid.length, other.paid.length], [0, 3], 'the next payment came from the wrong wallet');
  assert.equal(await site(), x.bea);
  assert.deepEqual(x.errors, []);
});

test('a wallet that cannot be read does not keep the keys out of the vault', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.worker(`(() => { const real = KS.getNwc; KS.getNwc = async (pk) => { if (pk === '${x.bea}') throw new Error('unreadable'); return real(pk); }; })()`);
  await x.reload();
  await x.front();
  const TOP = '#sheets .sheet:last-child';
  await x.evaluate(`HTMLAnchorElement.prototype.click = function () { window.__file = this.download; }; document.querySelector('.top [title="Settings"]').click()`);
  await x.waitFor(`!!document.querySelector('${TOP} button.row-link')`);
  await x.evaluate(`[...document.querySelectorAll('${TOP} button.row-link')].find((b) => /Export a vault/.test(b.textContent)).click()`);
  await x.waitFor(`!!document.querySelector('${TOP} form input')`);
  await x.evaluate(`document.querySelector('${TOP} form input').value = '${PIN}'`);
  await x.press('Continue', TOP);
  await x.waitFor(`document.querySelectorAll('${TOP} form input').length === 2`);
  await x.evaluate(`document.querySelectorAll('${TOP} form input').forEach((i) => { i.value = 'vault password'; })`);
  await x.press('Export', TOP);
  const said = await x.waitFor(`/could not be read/.test(document.querySelector('${TOP}').innerText) && document.querySelector('${TOP}').innerText`);
  assert.match(said, /Your vault has 2 accounts/);
  assert.match(said, /Bea/);
  assert.doesNotMatch(said, /Tester/);
  assert.match(await x.evaluate('window.__file'), /^coaster-vault-/);
  if (process.env.SHOTS) { await sleep(400); await x.screenshot(process.env.SHOTS + 'lost.png', { width: 360, height: 640 }); }
  assert.deepEqual(x.errors, []);
});
