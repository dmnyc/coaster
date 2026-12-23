'use strict';
// The same extension in Firefox: its worker is an event page there and the panel a sidebar.
// The panel runs in a tab, as in the Chrome tests, so opening the sidebar itself is not covered.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startExtension } = require('./helpers/real-extension-firefox.js');
const { startRelay, localCert, PIN } = require('./helpers/real-extension.js')._internals;
const { pretendWallet } = require('./helpers/wallet.js');

test('Firefox', { timeout: 120000 }, async (t) => {
  const w = pretendWallet('0a'.repeat(32));
  const web = await startRelay({ tls: localCert(), http: (q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<!doctype html><title>site</title><h1>site</h1>'); } });
  t.after(() => web.close());
  let x;
  try { x = await startExtension({ localHosts: ['one.test'], relayOptions: { onEvent: (e, r) => w.onEvent(e, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.reload();
  const page = await x.openPage('https://one.test:' + web.port + '/');

  const ask = async (expression) => {
    await page.evaluate(`(() => { window.__r = null; (async () => { try { __r = { ok: await (${expression}) }; } catch (e) { __r = { error: String(e && e.message || e) }; } })(); })()`);
    return async () => {
      for (let i = 0; i < 200; i++) { const r = await page.evaluate('window.__r'); if (r) return r; await x.sleep(50); }
      throw new Error('no answer to ' + expression);
    };
  };
  const card = () => x.waitFor(`document.querySelector('#approval .card') && !document.querySelector('#approval').hidden && document.querySelector('#approval').innerText`);
  const press = async (label, within = '#approval') => {
    const find = `[...document.querySelectorAll('${within} button')].find((b) => b.offsetParent && !b.disabled && b.textContent.trim() === ${JSON.stringify(label)})`;
    await x.waitFor('!!' + find);
    if (within === '#approval') await x.sleep(700); // a card takes no press for its first moments
    await x.evaluate(`void ${find}.click()`);
  };

  await t.test('a site signs in, and signs', async () => {
    let answer = await ask('window.nostr.getPublicKey()');
    assert.match(await card(), /one\.test/);
    await press('Allow once');
    assert.equal((await answer()).ok, x.me);
    answer = await ask(`window.nostr.signEvent({ kind: 1, created_at: 1700000000, tags: [], content: 'from Firefox' })`);
    assert.match(await card(), /from Firefox/);
    await press('Sign');
    const { ok } = await answer();
    assert.equal(ok.pubkey, x.me);
    assert.equal(await x.evaluate(`NostrTools.verifyEvent(${JSON.stringify(ok)})`), true);
  });

  await t.test('an event can be refused', async () => {
    const answer = await ask(`window.nostr.signEvent({ kind: 1, created_at: 1700000000, tags: [], content: 'no' })`);
    await card();
    await press('Reject');
    assert.ok((await answer()).error);
  });

  await t.test('the wallet connects and shows its balance', async () => {
    await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: w.connection(x.relay.url, '0c'.repeat(32)) });
    await press('Wallet', '.tabs');
    await x.waitFor(`document.querySelector('.balance') && document.querySelector('.balance').textContent.includes('50,000')`);
  });

  await t.test('dragging puts the accounts in order', async () => {
    await x.ok({ type: 'COASTER_ADD_ACCOUNT', generate: true, name: 'Cal' });
    await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
    await x.reload();
    await x.drag(`[...document.querySelectorAll('.item')].map((li) => { const r = li.querySelector('.item-main').getBoundingClientRect(); return [r.left + 60, r.top + r.height * .8]; })`);
    await x.waitFor(`[...document.querySelectorAll('.item')].findIndex((li) => li.dataset.pubkey === '${x.me}') === 1`);
    await x.sleep(300);
    const s = await x.ok({ type: 'COASTER_GET_STATE' });
    assert.deepEqual([s.accounts[1].pubkey, s.activePubkey], [x.me, x.me]);
  });

  await t.test('a vault opens again', async () => {
    const r = await x.evaluate(`(async () => { const v = await AccountVault.seal([{ pubkey: '${x.me}', npub: '', name: 'Tester', picture: '', nsec: 'nsec-stand-in', nwc: null }], '12345678'); return (await AccountVault.open(JSON.parse(JSON.stringify(v)), '12345678')).length; })()`);
    assert.equal(r, 1);
  });

  await t.test('it locks, and the PIN opens it', async () => {
    await x.ok({ type: 'COASTER_LOCK' });
    assert.equal((await x.ok({ type: 'COASTER_GET_STATE' })).locked, true);
    assert.equal((await x.ok({ type: 'COASTER_UNLOCK', pin: 'not the PIN' })).status, 'bad');
    assert.equal((await x.ok({ type: 'COASTER_GET_STATE' })).locked, true, 'a wrong PIN opened it');
    await x.ok({ type: 'COASTER_UNLOCK', pin: PIN });
    assert.equal((await x.ok({ type: 'COASTER_GET_STATE' })).locked, false);
  });
  assert.deepEqual(x.errors, []);
});
