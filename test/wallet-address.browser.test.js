'use strict';
// The Lightning address on the Wallet tab: there only when the wallet has one, copied by pressing it,
// and its code opened and closed beside it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites } = require('./helpers/sites.js');
const { pretendWallet } = require('./helpers/wallet.js');

test('the Lightning address on the Wallet tab', { timeout: 120000 }, async (t) => {
  const w = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (e, r) => w.onEvent(e, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  const base = w.connection(x.relay.url, '0c'.repeat(32));
  const connect = async (more) => {
    await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: base + more });
    await x.reload();
    await x.press('Wallet', '.tabs');
    await x.waitFor(`!!document.querySelector('.wallet-rows')`, 20000);
  };
  await t.test('a wallet without one shows nothing about it', async () => {
    await connect('');
    assert.equal(await x.evaluate(`!!document.querySelector('.address-line')`), false);
  });
  await t.test('a long one is cut short on its one line, and the code button keeps its place', async () => {
    await connect('&lud16=' + encodeURIComponent('a'.repeat(60) + '@pay.test'));
    await x.size({ width: 320, height: 700 });
    const [cut, height, right, width] = await x.evaluate(`(() => { const s = document.querySelector('.address-copy > span:last-child'), b = document.querySelector('.address-line .icon-btn').getBoundingClientRect(); return [s.scrollWidth > s.clientWidth, document.querySelector('.address-copy').offsetHeight, b.right, b.width]; })()`);
    assert.equal(cut, true);
    assert.equal(height, 44);
    assert.equal(width, 44);
    assert.ok(right <= await x.evaluate('document.documentElement.clientWidth'));
  });
  await t.test('pressing it copies it and says so, then shows it again', async () => {
    await connect('&lud16=me%40pay.test');
    const words = `document.querySelector('.address-copy').textContent`;
    assert.equal(await x.evaluate(words), 'me@pay.test');
    await x.evaluate(`navigator.clipboard.writeText = async (s) => { window.copied = s; }; document.querySelector('.address-copy').click()`);
    await x.waitFor(words + ` === 'Copied'`);
    assert.equal(await x.evaluate('window.copied'), 'me@pay.test');
    await x.waitFor(words + ` === 'me@pay.test'`, 5000);
  });
  await t.test('its code opens and closes', async () => {
    const press = `document.querySelector('.address-line .icon-btn').click()`;
    const state = () => x.evaluate(`[document.querySelector('.address-line .icon-btn').getAttribute('aria-expanded'), !!document.querySelector('.address-code .qr-view') && document.querySelector('.address-code .qr-view').getClientRects().length > 0]`);
    assert.deepEqual(await state(), ['false', false]);
    await x.evaluate(press);
    assert.deepEqual(await state(), ['true', true]);
    await x.evaluate(press);
    assert.deepEqual(await state(), ['false', false]);
  });
  await t.test('Manage wallet is under the transactions, and stands out while there is no backup', async () => {
    await x.waitFor(`!!document.querySelector('.wallet-rows .due')`, 20000);
    assert.equal(await x.evaluate(`!!(document.querySelector('.history').compareDocumentPosition(document.querySelector('.wallet-rows')) & Node.DOCUMENT_POSITION_FOLLOWING)`), true);
  });
});
