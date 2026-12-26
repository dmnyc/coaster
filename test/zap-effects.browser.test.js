'use strict';
// The lights of a payment: in the panel when it is sent there, over the page when a site asked for
// it, on no other page, and nowhere with Zap effects off.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');
const { pretendWallet, invoice } = require('./helpers/wallet.js');

test('zap effects', { timeout: 90000 }, async (t) => {
  const w = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (e, r) => w.onEvent(e, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: w.connection(x.relay.url, '0c'.repeat(32)) });
  const one = await x.openPage('https://one.test/');
  const two = await x.openPage('https://two.test/');
  await x.reload();
  await x.front();
  await x.size();
  await x.signIn(one);
  await x.gone();
  const TOP = '#sheets .sheet:last-child';
  const watch = (page) => page.evaluate(`window.__lit = 0; new MutationObserver((all) => { for (const m of all) for (const n of m.addedNodes) if (n.style && n.style.pointerEvents === 'none' && n.style.position === 'fixed') __lit++; }).observe(document.documentElement, { childList: true, subtree: true }); 0`);
  const lit = (page) => page.evaluate('window.__lit');
  await watch(one);
  await watch(two);

  const payFromSite = async (sats) => {
    const answer = await x.ask(one, `window.webln.enable().then(() => window.webln.sendPayment('${invoice(sats)}'))`);
    await x.waitFor(`document.querySelector('#approval .card')`);
    await sleep(700);
    await x.evaluate(`document.querySelector('#approval .card .primary, #approval .card-foot .primary').click()`);
    const r = await answer(20000);
    assert.ok(r.ok, JSON.stringify(r));
    await x.gone();
    await sleep(500);
  };
  const sendFromPanel = async (sats) => {
    await x.press('Wallet', '.tabs');
    await x.press('Send', '#view');
    await x.waitFor(`!!document.querySelector('${TOP} input')`);
    await x.evaluate(`{ const i = document.querySelector('${TOP} input'); i.value = '${invoice(sats)}'; i.dispatchEvent(new Event('input')); } 0`);
    await x.waitFor(`document.querySelector('${TOP} .primary').textContent === 'Pay ${sats} sats'`);
    await x.evaluate(`document.querySelector('${TOP} .primary').click()`);
    await x.waitFor(`/Paid ${sats} sats/.test(document.querySelector('${TOP}').innerText)`, 15000);
  };

  await t.test('sent from the panel: behind the words, as for one received', async () => {
    await sendFromPanel(21);
    assert.equal(await x.evaluate(`document.querySelectorAll('${TOP} .glow i').length`), 16);
    if (process.env.SHOTS) { await sleep(1300); await x.screenshot(process.env.SHOTS + 'zap-sent.png', { width: 360, height: 640 }); await x.size(); }
    await x.evaluate('CoasterUI.closeSheets()');
  });

  await t.test('asked for by a site: over that page, once, and gone again', async () => {
    await payFromSite(22);
    assert.equal(await lit(one), 1);
    assert.equal(await lit(two), 0);
    assert.equal(await one.evaluate(`document.elementFromPoint(20, 20) === document.querySelector('[popover]')`), false, 'it takes clicks');
    if (process.env.SHOTS && one.screenshot) await one.screenshot(process.env.SHOTS + 'zap-page.png');
    await sleep(5000);
    assert.equal(await one.evaluate(`!!document.querySelector('[popover]')`), false, 'it stayed');
  });

  await t.test('turned off in Settings, there are none; turned on, it shows what it is', async () => {
    await x.evaluate(`document.querySelector('.top .icon-btn:has(.icon-sliders)').click()`);
    const box = `[...document.querySelectorAll('${TOP} input')].find((i) => i.closest('label').textContent.includes('Zap effects'))`;
    await x.waitFor(`!!${box}`);
    assert.equal(await x.evaluate(`${box}.checked`), true);
    if (process.env.SHOTS) { await sleep(300); await x.screenshot(process.env.SHOTS + 'zap-setting.png', { width: 360, height: 640 }); await x.size(); }
    await x.evaluate(`${box}.click()`);
    await x.waitFor(`CoasterUI && true`);
    await sleep(300);
    assert.equal((await x.ok({ type: 'COASTER_GET_SETTINGS' })).zapEffects, false);
    assert.equal(await x.evaluate(`!!document.querySelector('.glow')`), false);
    await x.evaluate('CoasterUI.closeSheets()');
    await sendFromPanel(23);
    assert.equal(await x.evaluate(`!!document.querySelector('.glow')`), false);
    await x.evaluate('CoasterUI.closeSheets()');
    await payFromSite(24);
    assert.equal(await lit(one), 1, 'the page was lit with the effects off');
    await x.evaluate(`document.querySelector('.top .icon-btn:has(.icon-sliders)').click()`);
    await x.waitFor(`!!${box}`);
    await x.evaluate(`${box}.click()`);
    await x.waitFor(`!!document.querySelector('.glow.over')`);
    await x.waitFor(`!document.querySelector('.glow')`, 7000);
  });

  await t.test('Blackout has none: the row fades and switches off, and Dimmed brings the choice back', async () => {
    const row = `[...document.querySelectorAll('${TOP} label')].find((l) => l.textContent.includes('Zap effects'))`;
    const state = () => x.evaluate(`(() => { const l = ${row}, b = l.querySelector('input'); return { on: b.checked, off: b.disabled, faded: getComputedStyle(l).opacity < 1, top: Math.round(l.getBoundingClientRect().top) }; })()`);
    const look = (name) => x.evaluate(`[...document.querySelectorAll('${TOP} .choice label')].find((l) => l.textContent === '${name}').click()`);
    const was = await state();
    assert.deepEqual(was, { on: true, off: false, faded: false, top: was.top });
    await look('Blackout');
    await x.waitFor(`document.documentElement.dataset.mode === 'blackout'`);
    await x.waitFor(`${row}.classList.contains('resting')`);
    assert.deepEqual(await state(), { on: false, off: true, faded: true, top: was.top });
    await x.evaluate(`${row}.click()`);
    assert.equal((await state()).on, false, 'it can be pressed in Blackout');
    assert.equal((await x.ok({ type: 'COASTER_GET_SETTINGS' })).zapEffects, true);
    if (process.env.SHOTS) { await x.screenshot(process.env.SHOTS + 'zap-setting-blackout.png', { width: 360, height: 640 }); await x.size(); }
    // Off in Dimmed stays off after a visit to Blackout, and on comes back on.
    await look('Dimmed');
    await x.waitFor(`!${row}.classList.contains('resting')`);
    assert.deepEqual(await state(), was);
    await x.evaluate(`${row}.click()`);
    await x.waitFor(`!${row}.querySelector('input').disabled`);
    await look('Blackout');
    await x.waitFor(`${row}.classList.contains('resting')`);
    await look('Dimmed');
    await x.waitFor(`!${row}.classList.contains('resting')`);
    assert.equal((await state()).on, false);
    await x.evaluate(`${row}.click()`);
    await look('Blackout');
    await x.waitFor(`${row}.classList.contains('resting')`);
    assert.equal((await x.ok({ type: 'COASTER_GET_SETTINGS' })).zapEffects, true);
    await x.waitFor(`!document.querySelector('.glow')`, 7000); // the one that turning it on showed
    // Opened in Blackout, it is already resting.
    await x.evaluate('CoasterUI.closeSheets()');
    await x.evaluate(`document.querySelector('.top .icon-btn:has(.icon-sliders)').click()`);
    await x.waitFor(`!!${row}`);
    assert.deepEqual(await state().then(({ top, ...s }) => s), { on: false, off: true, faded: true });
    await x.evaluate('CoasterUI.closeSheets()');
    const before = await lit(one);
    await sendFromPanel(25);
    assert.equal(await x.evaluate(`!!document.querySelector('.glow')`), false);
    await x.evaluate('CoasterUI.closeSheets()');
    await payFromSite(26);
    assert.equal(await lit(one), before, 'the page was lit in Blackout');
  });
  assert.deepEqual(x.errors, []);
});
