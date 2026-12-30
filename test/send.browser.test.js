'use strict';
// Send, in one step as in Sidecar: the button names what is about to be paid, and pays that.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');
const { pretendWallet, invoice } = require('./helpers/wallet.js');

test('sending', { timeout: 90000 }, async (t) => {
  const w = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (e, r) => w.onEvent(e, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: w.connection(x.relay.url, '0c'.repeat(32)) });
  await x.reload();
  await x.front();
  await x.size();
  await x.press('Wallet', '.tabs');
  const TOP = '#sheets .sheet:last-child';
  const open = async () => { w.paid.length = 0; await x.press('Send', '#view'); await x.waitFor(`!!document.querySelector('${TOP} input')`); };
  const type = (n, value) => x.evaluate(`{ const i = document.querySelectorAll('${TOP} input')[${n}]; i.value = '${value}'; i.dispatchEvent(new Event('input')); } 0`);
  const button = () => x.evaluate(`document.querySelector('${TOP} .primary').textContent`);
  const reads = (words) => x.waitFor(`document.querySelector('${TOP} .primary').textContent === '${words}'`);
  const press = () => x.evaluate(`document.querySelector('${TOP} .primary').click()`);
  const done = (sats) => x.waitFor(`/Paid ${sats} sats/.test(document.querySelector('${TOP}').innerText)`, 15000);
  const shot = async (name) => { if (process.env.SHOTS) { await sleep(300); await x.screenshot(process.env.SHOTS + name + '.png', { width: 360, height: 640 }); await x.size(); } };
  const close = () => x.evaluate('CoasterUI.closeSheets()');

  await t.test('an invoice says what it is for, and one press pays it', async () => {
    await open();
    assert.equal(await button(), 'Pay');
    await type(0, invoice(21, 'two coffees'));
    await reads('Pay 21 sats');
    assert.match(await x.evaluate(`document.querySelector('${TOP} .asks').innerText`), /21\s*sats\s*Expires in 1 h\s*two coffees/);
    await shot('send-invoice');
    await press();
    await done(21);
    assert.equal(w.paid.length, 1);
    await close();
  });

  await t.test('pressed before the invoice is read, nothing is paid', async () => {
    await open();
    await type(0, invoice(22));
    await press();
    await reads('Pay 22 sats');
    await sleep(300);
    assert.equal(w.paid.length, 0);
    await close();
  });

  await t.test('a large one asks first, and a change asks again', async () => {
    await open();
    await type(0, invoice(6000));
    await reads('Confirm amount above');
    await press();
    await reads('Pay 6,000 sats');
    await press(); // the second half of a double-click
    await sleep(300);
    assert.equal(w.paid.length, 0);
    await type(0, invoice(7000));
    await reads('Confirm amount above');
    await press();
    await reads('Pay 7,000 sats');
    await sleep(700);
    await press();
    await done('7,000');
    assert.equal(w.paid.length, 1);
    await close();
  });

  await t.test('what is not an invoice says so', async () => {
    await open();
    await type(0, 'hello');
    await press();
    await x.waitFor(`/Enter a Lightning invoice or address/.test(document.querySelector('${TOP} .error').textContent)`);
    await close();
  });

  await t.test('an address takes an amount, and trying again sends the same invoice', async () => {
    await x.worker(`globalThis.__asked = 0; lightningAddressInvoice = async () => { globalThis.__asked++; return '${invoice(33)}'; }; 0`);
    await open();
    await type(0, 'bea@pay.test');
    await type(1, 33);
    await reads('Pay 33 sats');
    assert.equal(await x.worker('globalThis.__asked'), 0, 'the address was asked before Pay');
    await shot('send-address');
    w.behave = async () => ({ error: { code: 'PAYMENT_FAILED', message: 'no route' } });
    await press();
    await x.waitFor(`!!document.querySelector('${TOP} .error').textContent`, 15000);
    w.behave = async () => ({});
    await press();
    await done(33);
    assert.equal(await x.worker('globalThis.__asked'), 1);
    await close();
  });
  assert.deepEqual(x.errors, []);
});
