'use strict';
// What the panel says out loud, and that it never covers an approval.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep, SK, PIN } = require('./helpers/sites.js');

test('toasts', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.reload();
  const one = await x.openPage('https://one.test/');
  await x.front();
  await x.signIn(one);
  await x.gone();
  const says = (text) => x.waitFor(`[...document.querySelectorAll('.toast.shown')].some((e) => e.textContent === ${JSON.stringify(text)})`);
  const all = () => x.evaluate(`[...document.querySelectorAll('.toast')].map((e) => e.textContent)`);
  const clear = async () => { await x.evaluate(`document.querySelectorAll('.toast').forEach((e) => e.click())`); await x.waitFor(`!document.querySelector('.toast')`); };
  const shot = async (name) => { if (process.env.SHOTS) { await sleep(400); await x.screenshot(process.env.SHOTS + name + '.png', { width: 360, height: 640 }); } };
  const unlock = async () => { await x.ok({ type: 'COASTER_UNLOCK', pin: PIN }); await x.waitFor(`!!document.querySelector('#view')`); };

  await t.test('switching accounts', async () => {
    await x.evaluate(`[...document.querySelectorAll('.item-main')].find((b) => b.textContent.startsWith('BBea') || /Bea/.test(b.textContent)).click()`);
    await says('Switched to Bea');
    await shot('switched');
    await clear(); // and a tap puts one away
  });

  await t.test('locking says so once, and goes by itself', async () => {
    await x.evaluate(`document.querySelector('.icon-btn[title="Lock"]').click()`);
    await says('Locked');
    assert.deepEqual(await all(), ['Locked']);
    await shot('locked');
    await x.waitFor(`!document.querySelector('.toast')`, 5000);
    await unlock();
  });

  await t.test('locking by itself says why', async () => {
    await x.worker('lockKeystore(true)');
    await says('Locked due to inactivity');
    assert.deepEqual(await all(), ['Locked due to inactivity']);
    await clear();
    await unlock();
  });

  await t.test('the same words do not stack, and a site’s text stays text', async () => {
    await x.evaluate(`CoasterUI.toast('Again'); CoasterUI.toast('Again'); CoasterUI.toast('<b>x</b>', 'error')`);
    await says('<b>x</b>');
    assert.deepEqual(await all(), ['Again', '<b>x</b>']);
    await clear();
  });

  await t.test('a site’s payment, and one that failed', async () => {
    await x.worker(`tellPanelPayment('paymentSettled', { ok: true, sats: 2100 })`);
    await says('Sent 2,100 sats');
    await x.worker(`tellPanelPayment('paymentSettled', { ok: false, sats: 5, error: 'Not enough balance' })`);
    await says('Not enough balance');
    await shot('payment');
    await clear();
  });

  await t.test('nothing covers an approval: it waits until the card is answered', async () => {
    await x.evaluate(`CoasterUI.toast('Up already')`);
    await says('Up already');
    const answer = await x.ask(one, `window.nostr.signEvent({ kind: 1, created_at: ${Math.floor(Date.now() / 1000)}, tags: [], content: 'hi' })`);
    await x.card();
    assert.equal(await x.evaluate(`getComputedStyle(document.querySelector('#toasts')).visibility`), 'hidden');
    await x.worker(`tellPanelPayment('paymentSettled', { ok: false, sats: 5, error: 'Try again later' })`);
    await sleep(400);
    assert.equal((await all()).includes('Try again later'), false);
    await x.press('Reject');
    await answer();
    await x.gone();
    await says('Try again later');
    await clear();
  });

  await t.test('erasing says so after starting over', async () => {
    await x.evaluate(`document.querySelector('.icon-btn[title="Settings"]').click()`);
    await x.evaluate(`[...document.querySelectorAll('.sheet .row-link')].find((b) => b.textContent.startsWith('Erase everything')).click()`);
    await x.evaluate(`document.querySelector('.sheet:last-child input').value = 'ERASE'`);
    await x.press('Erase everything', '.sheet:last-child');
    await says('Coaster erased');
    assert.equal(await x.evaluate(`!!document.querySelector('.setup')`), true);
  });
  assert.deepEqual(x.errors, []);
});
