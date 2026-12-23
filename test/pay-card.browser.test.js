'use strict';
// “Pay with Coaster” on a page showing an invoice, in a real Chrome with a pretend wallet.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { startWithSites, sleep } = require('./helpers/sites.js');
const { pretendWallet, invoice } = require('./helpers/wallet.js');

test('pay card', { timeout: 120000 }, async (t) => {
  const wallet = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (ev, r) => wallet.onEvent(ev, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: wallet.connection(x.relay.url, '0c'.repeat(32)) });
  await x.reload();
  const page = await x.openPage('https://one.test/');

  const put = (html) => page.evaluate(`document.body.innerHTML = ${JSON.stringify(html)}; 0`);
  const dialog = (inner) => `<div role="dialog" style="position:fixed;inset:20% 30%;background:#222;color:#fff">${inner}</div>`;
  const connectWindow = (inv) => dialog(`<bc-payment invoice="${inv}"></bc-payment>`);
  const text = (sel = '.card') => page.inShadow(sel, 'this.innerText');
  const until = async (what, ms = 6000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { const r = await what(); if (r) return r; }
    throw new Error('waited for ' + what);
  };
  const press = async (sel) => {
    await until(() => page.inShadow(sel, 'this.getClientRects().length > 0 && !this.disabled'));
    await sleep(700); // it takes no press for its first 0.6 s
    const [left, top] = await page.inShadow(sel, '(() => { const r = this.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }).call(this)');
    await page.clickAt(left, top);
  };
  const nothing = async (why) => { await sleep(1300); assert.equal(await text(), null, why); };
  const paid = (inv) => wallet.paid.filter((p) => p === inv).length;
  const shot = async (name) => { if (process.env.SHOTS && page.screenshot) { await sleep(300); const f = process.env.SHOTS + name + '.png'; const r = await page.screenshot(f); if (r && !fs.existsSync(f)) fs.writeFileSync(f, Buffer.from(r, 'base64')); } };

  await t.test('a site that is not signed in is left alone', async () => {
    await put(connectWindow(invoice(212)));
    await nothing('not signed in');
  });

  await put('');
  await x.front();
  await x.signIn(page);
  await x.gone();

  await t.test('pays, and the page’s own window is told', async () => {
    const inv = invoice(212, 'Not a chunk of pineapple');
    await put(connectWindow(inv));
    await page.evaluate(`window.__paid = null; document.addEventListener('bc:onpaid', (e) => { __paid = e.detail.preimage; }); 0`);
    const words = await until(text);
    for (const part of ['212', 'Not a chunk of pineapple', 'one.test', 'Pay with Coaster', 'Not now']) assert.ok(words.includes(part), part + ' in ' + words);
    await page.viewport({ width: 1280, height: 800 });
    await page.press('Enter'); // meant for the page
    await sleep(700);
    await page.press('Enter');
    await sleep(200);
    assert.ok((await text()).includes('Not now'), 'Enter does not pay');
    await shot('ask');
    await press('.pay');
    await until(async () => (await text()).includes('Nothing has left your wallet yet'));
    await shot('waiting');
    assert.equal(paid(inv), 0);
    await page.evaluate(`document.body.innerHTML = document.body.innerHTML; 0`); // the page redraws: the card stays
    await sleep(600);
    assert.ok(await text());
    await x.press('Pay 212 sats');
    await until(async () => /Paid 212 sats/.test(await text('.note') || ''));
    await shot('paid');
    assert.equal(paid(inv), 1);
    assert.equal(await page.evaluate('__paid'), '00'.repeat(32));
    assert.equal(await page.evaluate(`document.querySelector('bc-payment').getAttribute('paid')`), 'paid');
    await until(async () => (await text('.note')) === null);
    await nothing('a paid invoice still on the page');
  });

  await t.test('the page cannot press it, or read it', async () => {
    const inv = invoice(33);
    await put(connectWindow(inv));
    await until(text);
    await page.clickInShadow('.pay'); // a scripted click
    await sleep(500);
    assert.ok((await text()).includes('Pay with Coaster'));
    assert.equal(await page.evaluate(`[...document.documentElement.children].some((e) => e.shadowRoot)`), false);
    await press('.no');
    await nothing('put away');
    assert.equal(paid(inv), 0);
  });

  await t.test('Reject closes it, and a refusal can be tried again', async () => {
    await put(connectWindow(invoice(34)));
    await press('.pay');
    await x.press('Reject');
    await until(async () => (await text()) === null);
    const inv = invoice(35);
    wallet.behave = async () => ({ error: { code: 'INSUFFICIENT_BALANCE', message: 'not enough sats' } });
    await put(connectWindow(inv));
    await press('.pay');
    await x.press('Pay 35 sats');
    await until(async () => /Not enough sats/.test(await text() || ''));
    assert.ok((await text()).includes('Try again'));
    await shot('failed');
    wallet.behave = async () => ({});
    await press('.pay');
    await x.press('Pay 35 sats');
    await until(async () => /Paid/.test(await text('.note') || ''));
  });

  await t.test('inside a budget it pays without a second question', async () => {
    await x.ok({ type: 'COASTER_SET_BUDGET', host: 'one.test', pubkey: x.me, budgetSats: 100 });
    const inv = invoice(21);
    await put(dialog(`<input readonly value="${inv}">`));
    await press('.pay');
    await until(async () => /Paid 21 sats/.test(await text('.note') || ''));
    assert.equal(paid(inv), 1);
    await x.ok({ type: 'COASTER_SET_BUDGET', host: 'one.test', pubkey: x.me, budgetSats: 0 });
  });

  await t.test('finds the shapes payment windows come in', async () => {
    const shapes = {
      link: (i) => dialog(`<a href="lightning:${i.toUpperCase()}">pay</a>`),
      'text by a QR code': (i) => `<div><img alt="QR code" width="200" height="200"><p>${i}</p></div>`,
      'a plain overlay': (i) => `<div style="position:fixed;inset:0;z-index:50"><textarea>${i}</textarea></div>`,
    };
    for (const [name, shape] of Object.entries(shapes)) {
      await put(shape(invoice(50)));
      assert.ok((await until(text).catch(() => { throw new Error('no card for ' + name); })).includes('50'), name);
      await put('');
      await until(async () => (await text()) === null); // gone with the invoice
    }
    await page.evaluate(`(() => { const e = document.createElement('x-pay'); e.attachShadow({ mode: 'open' }).innerHTML = ${JSON.stringify(connectWindow(invoice(51)))}; document.body.append(e); })(); 0`);
    assert.ok((await until(text)).includes('51'));
  });

  await t.test('leaves feeds, and invoices Coaster would not pay, alone', async () => {
    const inv = invoice(60);
    await put(`<main><article><canvas width="300" height="200"></canvas><p>zap me ${inv}</p><a href="lightning:${inv}">pay</a></article></main>`);
    await nothing('in a feed');
    await put(connectWindow(inv.replace('lnbc600n1', 'lnbc1')));
    await nothing('no amount');
    await put(connectWindow(invoice(100000000)));
    await nothing('over the limit');
    await put(connectWindow('lnbc600n1' + 'q'.repeat(300)));
    await nothing('expired in 1970');
  });

  await t.test('no card without a wallet, on a blocked site, or once turned off', async () => {
    await x.ok({ type: 'COASTER_SET_LEVEL', pubkey: x.me, host: 'one.test', level: 'blocked' });
    await put(connectWindow(invoice(70)));
    await nothing('blocked');
    await x.ok({ type: 'COASTER_SET_LEVEL', pubkey: x.me, host: 'one.test', level: 'ask' });
    await x.ok({ type: 'COASTER_SET_INVOICES_DISABLED', host: 'one.test', disabled: true });
    await put(connectWindow(invoice(71)));
    await nothing('payments off');
    await x.ok({ type: 'COASTER_SET_INVOICES_DISABLED', host: 'one.test', disabled: false });

    await x.ok({ type: 'COASTER_SET_SETTINGS', settings: { appearance: 'blackout', language: 'ar' } });
    await page.viewport({ width: 380, height: 700 });
    await put(connectWindow(invoice(12345, 'تجربة')));
    await until(text);
    await shot('blackout-ar');
    assert.equal(await page.inShadow('.card', 'this.dir'), 'rtl');
    assert.ok(await page.inShadow('.card', 'this.scrollWidth <= this.clientWidth'));
    await x.ok({ type: 'COASTER_SET_SETTINGS', settings: { appearance: 'dimmed', language: 'en' } });

    await press('label input');
    await until(async () => (await text()) === null);
    assert.equal((await x.ok({ type: 'COASTER_GET_SETTINGS' })).payCard, false);
    await put(connectWindow(invoice(73)));
    await nothing('turned off');
  });
  assert.deepEqual(x.errors, []);
});
