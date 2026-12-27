'use strict';
// Receive: the wallet's Lightning address as a code a camera can read with the logo on it, and
// amounts to tap.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');
const { pretendWallet } = require('./helpers/wallet.js');
const { scanner } = require('./helpers/scan.js');

test('receiving', { timeout: 60000 }, async (t) => {
  const w = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (e, r) => w.onEvent(e, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.reload();
  await x.front();
  await x.size();
  const connect = (extra = '') => x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, force: true, connection: w.connection(x.relay.url, '0c'.repeat(32)) + extra });
  const open = async () => {
    await x.press('Accounts', '.tabs');
    await x.press('Wallet', '.tabs');
    await x.press('Receive', '#view');
    await x.waitFor(`!!document.querySelector('.presets')`);
  };
  const press = (n) => x.evaluate(`document.querySelectorAll('.presets button')[${n}].click()`);
  const state = () => x.evaluate(`[document.querySelector('.sheet input[inputmode=numeric]').value, [...document.querySelectorAll('.presets button')].map((b) => b.getAttribute('aria-pressed') === 'true')]`);
  const tab = (n) => x.evaluate(`document.querySelectorAll('.sheet .choice input')[${n}].click()`);
  const scan = await scanner(t, x);

  await t.test('no address, no code; the amount is ready to type', async () => {
    await connect();
    await open();
    assert.equal(await x.evaluate(`document.querySelectorAll('.sheet .qr-view').length`), 0);
    assert.equal(await x.evaluate(`document.activeElement.inputMode`), 'numeric');
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'none.png', { width: 360, height: 640 });
    await x.evaluate('CoasterUI.closeSheets()');
  });

  for (const address of ['me@pay.test', 'a.much.longer.name.than.most.people.have@wallet.example-lightning.test']) {
    await t.test('the code reads with the logo on it: ' + address.length + ' characters', async () => {
      await connect('&lud16=' + encodeURIComponent(address));
      await open();
      assert.equal(await x.evaluate(`document.querySelector('.address').hidden`), true, 'it opens on the invoice, as in Sidecar');
      assert.equal(await x.evaluate(`document.querySelector('.sheet .card-close').getBoundingClientRect().bottom <= 640`), true, 'Close is out of view');
      await tab(1);
      assert.equal(await scan(String(address.length)), 'lightning:' + address);
      await x.evaluate(`document.documentElement.dataset.mode = 'blackout'`);
      assert.equal(await scan('blackout-' + address.length), 'lightning:' + address, 'in Blackout');
      await x.evaluate(`document.documentElement.dataset.mode = 'dimmed'`);
      assert.equal(await x.evaluate(`document.querySelectorAll('.sheet .qr-code path').length`), 2, 'the logo is not in the middle');
      assert.equal(await x.evaluate(`document.documentElement.scrollWidth <= 360 && document.querySelector('.card-sheet').scrollWidth <= 360`), true, 'wider than the panel');
      await tab(0);
      if (address.length < 20) await x.evaluate('CoasterUI.closeSheets()');
    });
  }

  await t.test('a button at work keeps its color under the mouse', async () => {
    const go = `.sheet button.primary`;
    const color = () => x.evaluate(`getComputedStyle(document.querySelector('${go}')).backgroundColor`);
    const rest = await color();
    await x.evaluate(`document.querySelector('${go}').scrollIntoView()`);
    await x.hover(go);
    await x.waitFor(`document.querySelector('${go}').matches(':hover')`);
    await x.evaluate(`(() => { const b = document.querySelector('${go}'); b.disabled = true; b.setAttribute('aria-busy', 'true'); })()`);
    assert.equal(await color(), rest);
    await x.evaluate(`(() => { const b = document.querySelector('${go}'); b.disabled = false; b.removeAttribute('aria-busy'); })()`);
  });

  await t.test('a tapped amount fills the field, and the invoice is for it', async () => {
    assert.deepEqual(await state(), ['', [false, false, false, false]]);
    await press(2);
    assert.deepEqual(await state(), ['5000', [false, false, true, false]]);
    await press(1);
    assert.deepEqual(await state(), ['1000', [false, true, false, false]]);
    await x.evaluate(`(() => { const i = document.querySelector('.sheet input[inputmode=numeric]'); i.value = 150; i.dispatchEvent(new Event('input')); })()`);
    assert.deepEqual(await state(), ['150', [false, false, false, false]]);
    await press(1);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'picked.png', { width: 360, height: 640 });
    await x.size();
    await x.evaluate(`document.querySelector('.card-sheet').scrollTop = 9999`);
    await x.press('Create invoice', '.sheet');
    await x.waitFor(`document.querySelector('.sheet .amount') && document.querySelector('.sheet .amount').textContent.includes('1,000')`);
    const code = await scan('invoice') || '';
    assert.match(code, /^LNBC10000N1/);
    assert.equal(await x.evaluate(`document.querySelector('.card-sheet').scrollTop`), 0, 'the amount is out of sight');
    // The same invoice in full as text, and a real one's length still leaves the buttons in view.
    assert.equal(await x.evaluate(`document.querySelector('.invoice-text').textContent.toUpperCase()`), code);
    await x.evaluate(`(() => { const e = document.querySelector('.invoice-text'); e.textContent = e.textContent.padEnd(330, 'q'); })()`);
    await x.size();
    assert.ok(await x.evaluate(`document.querySelector('.sheet .buttons').getBoundingClientRect().bottom <= innerHeight`));
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'invoice-text.png', { width: 360, height: 640 });
  });

  await t.test('the paper is full white in every mode, until someone dims it; the code can be made larger', async () => {
    await connect('&lud16=me%40pay.test');
    await x.evaluate('CoasterUI.closeSheets()');
    await open();
    await tab(1);
    await sleep(400); // the card has finished opening
    const q = (what) => x.evaluate(`(() => { const v = [...document.querySelectorAll('.sheet .qr-view')].pop(); ${what} })()`);
    const look = () => q(`const p = v.querySelector('.qr-paper'), s = getComputedStyle(p); return [s.backgroundColor, s.filter, Math.round(p.getBoundingClientRect().width)]`);
    const slide = (n) => q(`const i = v.querySelector('.qr-light'); i.value = ${n}; i.dispatchEvent(new Event('input'))`);
    for (const mode of ['dimmed', 'blackout']) {
      await x.evaluate(`document.documentElement.dataset.mode = '${mode}'`);
      assert.deepEqual(await look(), ['rgb(255, 255, 255)', 'none', 220], mode);
    }
    await slide(55);
    assert.equal((await look())[1], 'brightness(0.55)');
    assert.equal(await scan('dimmest'), 'lightning:me@pay.test', 'dimmed');
    await q(`v.querySelector('.qr-size').click()`);
    await sleep(400);
    const [, , wide] = await look();
    assert.ok(wide > 260 && wide <= 328, 'enlarged to ' + wide);
    assert.equal(await q(`return v.querySelector('.qr-size').title`), 'Shrink QR code');
    assert.equal(await scan('enlarged'), 'lightning:me@pay.test', 'enlarged');
    await x.reload();
    await open();
    await tab(1);
    await sleep(400);
    assert.deepEqual(await look(), ['rgb(255, 255, 255)', 'brightness(0.55)', 220], 'the brightness is kept, the size is not');
    assert.equal(await q(`return v.querySelector('.qr-light').value`), '55');
    await slide(100);
    assert.equal((await look())[1], 'none');
  });
  await sleep(100);
  assert.deepEqual(x.errors, []);
});
