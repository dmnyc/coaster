'use strict';
// An amount changes when it is typed and at no other time: not under the scroll wheel, and not with
// the arrow keys, which a number field would both allow.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');
const { pretendWallet, invoice } = require('./helpers/wallet.js');

test('amount fields', { timeout: 90000 }, async (t) => {
  const w = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (e, r) => w.onEvent(e, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: w.connection(x.relay.url, '0c'.repeat(32)) });
  await x.reload();
  await x.front();
  await x.size();
  await x.press('Wallet', '.tabs');
  const value = (field) => x.evaluate(`${field}.value`);
  const holds = async (field) => {
    await x.evaluate(`${field}.focus()`);
    const before = await value(field);
    const [px, py] = await x.evaluate(`(() => { const r = ${field}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    await x.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py });
    for (const deltaY of [-120, -120, 120]) { await x.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: px, y: py, deltaX: 0, deltaY }); await sleep(80); }
    assert.equal(await value(field), before, 'the wheel changed it');
    await x.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
    assert.equal(await value(field), before, 'an arrow key changed it');
  };
  const amount = `[...document.querySelectorAll('.sheet label, .sheet .field')].find((l) => /Amount in sats/.test(l.textContent)).querySelector('input')`;

  await t.test('Receive', async () => {
    await x.press('Receive', '#view');
    await x.press('1K', '.sheet');
    await holds(amount);
    for (const [put, kept] of [['1,000', '1000'], ['12.50', '12'], ['-5', '5'], ['٢٥٠', '250'], ['۲۵۰', '250'], ['२५०', '250'], ['abc', '']]) {
      await x.evaluate(`${amount}.select()`);
      await x.cdp('Input.insertText', { text: put });
      assert.equal(await value(amount), kept, put);
    }
    await x.evaluate('CoasterUI.closeSheets()');
  });

  await t.test('Send', async () => {
    await x.press('Send', '#view');
    await x.evaluate(`{ const i = document.querySelector('.sheet input'); i.value = 'ann@pay.test'; i.dispatchEvent(new Event('input')); } 0`);
    await x.evaluate(`${amount}.focus()`);
    await x.cdp('Input.insertText', { text: '500' });
    await holds(amount);
    assert.equal(await x.evaluate(`document.querySelector('.sheet .primary').textContent`), 'Pay 500 sats');
    await x.evaluate('CoasterUI.closeSheets()');
  });

  await t.test('the daily budget on a payment card', async () => {
    const page = await x.openPage('https://one.test/');
    await x.front();
    await x.signIn(page);
    await x.gone();
    const pay = await x.ask(page, `window.webln.enable().then(() => window.webln.sendPayment(${JSON.stringify(invoice(21))}))`);
    await x.waitFor(`document.querySelector('#approval .allowance input[type=checkbox]')?.offsetParent != null`);
    await x.evaluate(`document.querySelector('#approval .allowance input[type=checkbox]').click()`);
    await holds(`document.querySelector('#approval .allowance-amount input')`);
    await x.press('Reject');
    assert.ok((await pay()).error);
  });
  assert.deepEqual(x.errors, []);
});
