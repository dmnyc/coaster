'use strict';
// Coaster is the lite edition of Sidecar, so hands that know one know the other: the same places,
// and the same taps.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep, SK } = require('./helpers/sites.js');

test('as in Sidecar', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.cal, name: 'Cal' });
  await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
  await x.reload();
  await x.front();
  await x.size();
  const active = async () => (await x.ok({ type: 'COASTER_GET_STATE' })).activePubkey;
  const lines = (find) => x.evaluate(`(() => { const e = ${find}; return [e.querySelector('.who-name').textContent, e.querySelector('.who-sub').textContent]; })()`);
  const shot = async (name) => { if (process.env.SHOTS) { await sleep(300); await x.screenshot(process.env.SHOTS + name + '.png', { width: 360, height: 640 }); await x.size(); } };

  await t.test('the tabs, and the X that closes Settings', async () => {
    assert.deepEqual(await x.evaluate(`[...document.querySelectorAll('.tabs button')].map((b) => b.textContent)`), ['Accounts', 'Activity', 'Sites', 'Wallet']);
    await x.evaluate(`document.querySelector('.icon-btn[title="Settings"]').click()`);
    const at = await x.evaluate(`(() => { const b = document.querySelector('.sheet .sheet-head .icon-btn'); return [b.title, innerWidth - b.getBoundingClientRect().right < 20]; })()`);
    assert.deepEqual(at, ['Close', true]);
    await shot('like-settings');
    await x.evaluate(`document.querySelector('.sheet .sheet-head .icon-btn').click()`);
    assert.equal(await x.evaluate(`document.querySelectorAll('.sheet').length`), 0);
  });

  await t.test('in the list, one tap asks and a second switches', async () => {
    await x.evaluate(`document.querySelector('.more').click()`);
    const row = (n) => `document.querySelectorAll('#view .item')[${n}]`;
    const before = await lines(row(1));
    await x.evaluate(row(1) + `.querySelector('.item-main').click()`);
    assert.deepEqual(await lines(row(1)), ['Set as active?', 'Tap again to confirm']);
    assert.equal(await active(), x.me);
    await shot('like-asking');
    // The X at its end is the way out, where the options were.
    await x.evaluate(row(1) + `.querySelector('.icon-btn[title="Cancel"]').click()`);
    assert.deepEqual(await lines(row(1)), before);
    assert.match(await x.evaluate(row(1) + `.querySelector('.icon-btn').title`), /^Options for/);
    // Asking on another row stops asking on the first.
    await x.evaluate(row(1) + `.querySelector('.item-main').click()`);
    await x.evaluate(row(2) + `.querySelector('.item-main').click()`);
    assert.deepEqual(await lines(row(1)), before);
    assert.equal(await active(), x.me);
    await x.evaluate(row(2) + `.querySelector('.item-main').click()`);
    await x.waitFor(`document.querySelector('.pill-name').textContent !== 'Tester'`);
    assert.notEqual(await active(), x.me);
  });

  await t.test('and the same in the menu at the top', async () => {
    const was = await active();
    await x.evaluate(`document.querySelector('.pill').click()`);
    const mine = `[...document.querySelectorAll('.switcher .option-row')].find((r) => /Tester/.test(r.textContent))`;
    await x.evaluate(mine + `.querySelector('.option').click()`);
    assert.deepEqual(await lines(mine), ['Switch to Tester?', 'Tap again to confirm']);
    assert.equal(await active(), was);
    await shot('like-menu');
    await x.evaluate(mine + `.querySelector('.option').click()`);
    await x.waitFor(`document.querySelector('.pill-name').textContent === 'Tester'`);
    assert.equal(await x.evaluate(`!!document.querySelector('.switcher')`), false);
  });
  assert.deepEqual(x.errors, []);
});
