'use strict';
// The account list folds from seven accounts to five, the active one always among them, then a
// button for the rest.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');

test('folding the accounts', { timeout: 90000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.front();
  await x.size();
  const add = () => x.ok({ type: 'COASTER_ADD_ACCOUNT', generate: true });
  const rows = () => x.evaluate(`[...document.querySelectorAll('.item')].map((li) => li.dataset.pubkey)`);
  const more = () => x.evaluate(`(() => { const b = document.querySelector('.more'); return b.hidden ? null : [b.textContent, b.getAttribute('aria-expanded')]; })()`);
  const press = () => x.evaluate(`document.querySelector('.more').click()`);
  const shot = async (name) => { if (process.env.SHOTS) { await sleep(400); await x.screenshot(process.env.SHOTS + name + '.png', { width: 360, height: 640 }); } };
  await add();
  await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
  await x.reload();
  let all;

  await t.test('six all show', async () => {
    for (let i = 0; i < 4; i++) await add();
    await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
    await x.reload();
    assert.equal((await rows()).length, 6);
    assert.equal(await more(), null);
  });

  await t.test('eight fold to five, in your order, with the active one among them', async () => {
    await add(); await add();
    await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
    await x.reload();
    all = (await x.ok({ type: 'COASTER_GET_STATE' })).accounts.map((a) => a.pubkey);
    assert.equal(all.length, 8);
    assert.deepEqual(await rows(), all.slice(0, 5));
    assert.deepEqual(await more(), ['3 more accounts', 'false']);
    await shot('fold-closed');
    await press();
    assert.deepEqual(await rows(), all);
    assert.deepEqual(await more(), ['Show less', 'true']);
    await shot('fold-open');
    await press();
    assert.equal((await rows()).length, 5);
    await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: all[6] });
    await x.reload();
    assert.deepEqual(await rows(), [...all.slice(0, 4), all[6]]);
  });

  await t.test('a folded list keeps its order under Alt and an arrow', async () => {
    await x.evaluate(`document.querySelector('.item .item-main').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }))`);
    assert.deepEqual((await x.ok({ type: 'COASTER_GET_STATE' })).accounts.map((a) => a.pubkey), all);
  });

  await t.test('leaving the tab folds it, and a new account opens it', async () => {
    await press();
    await x.press('Sites', '.tabs');
    await x.press('Accounts', '.tabs');
    assert.equal((await rows()).length, 5);
    await add();
    await x.worker(`announce('locked')`); // the panel reads the accounts again
    await x.waitFor(`document.querySelectorAll('.item').length === 9`);
  });

  await t.test('and so does a quiet spell, but not behind a sheet', async () => {
    await x.reload();
    // The same 30 seconds, sooner.
    await x.evaluate(`(() => { const real = setTimeout; window.setTimeout = (f, ms, ...a) => real(f, ms === 30000 ? 600 : ms, ...a); })()`);
    await press();
    await x.evaluate(`document.querySelector('.item .item-actions button').click()`);
    await sleep(1500);
    assert.equal((await rows()).length, 9);
    await x.evaluate('CoasterUI.closeSheets()');
    await x.waitFor(`document.querySelectorAll('.item').length === 5`, 3000);
    assert.deepEqual(await more(), ['4 more accounts', 'false']);
  });
  assert.deepEqual(x.errors, []);
});
