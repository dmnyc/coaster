'use strict';
// Putting the accounts in order with a real mouse, and with the keyboard.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep, SK } = require('./helpers/sites.js');

test('ordering accounts', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', generate: true, name: 'Cal' });
  await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
  await x.reload();
  await x.front();
  await x.size();
  const names = () => x.evaluate(`[...document.querySelectorAll('.item .who-name')].map((e) => e.textContent)`);
  const kept = async () => (await x.ok({ type: 'COASTER_GET_STATE' })).accounts.map((a) => a.pubkey);
  const tops = () => x.evaluate(`[...document.querySelectorAll('.item')].map((e) => Math.round(e.getBoundingClientRect().top))`);
  const at = (n, part = 0.5) => x.evaluate(`(() => { const r = document.querySelectorAll('.item')[${n}].getBoundingClientRect(); return [r.left + 60, r.top + r.height * ${part}]; })()`);
  const mouse = (type, [px, py]) => x.cdp('Input.dispatchMouseEvent', { type, x: px, y: py, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const drag = async (from, to, part) => {
    const a = await at(from); const b = await at(to, part);
    await mouse('mousePressed', a);
    for (let i = 1; i <= 8; i++) { await mouse('mouseMoved', [a[0], a[1] + ((b[1] - a[1]) * i) / 8]); await sleep(16); }
    await sleep(60);
    return b;
  };
  assert.equal((await names()).length, 3);
  const [one, two, three] = await names();
  const keys = await kept();

  await t.test('the row follows the mouse, a line says where it lands, and nothing else moves', async () => {
    const before = await tops();
    const end = await drag(0, 2, 0.9);
    const during = await tops();
    assert.ok(during[0] > before[0] + 60, JSON.stringify([before, during]));
    assert.deepEqual(during.slice(1), before.slice(1));
    assert.equal(await x.evaluate(`document.querySelectorAll('.item')[2].matches('.land-after')`), true);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'drag.png', { width: 360, height: 420 });
    await mouse('mouseReleased', end);
    await sleep(350);
    assert.deepEqual(await names(), [two, three, one]);
    assert.deepEqual(await kept(), [keys[1], keys[2], keys[0]]);
    assert.equal(await x.evaluate(`document.querySelector('.item.on .who-name').textContent`), one, 'letting go switched accounts');
    assert.equal(await x.evaluate(`document.querySelectorAll('.dragging, .sorting, .land-before, .land-after').length`), 0);
  });

  await t.test('Escape puts it back', async () => {
    await x.evaluate(`document.querySelector('.item .item-main').focus()`);
    const end = await drag(2, 0, 0.1);
    assert.equal(await x.evaluate(`document.querySelectorAll('.item')[0].matches('.land-before')`), true);
    await x.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await mouse('mouseReleased', end);
    await sleep(300);
    assert.deepEqual(await names(), [two, three, one]);
  });

  await t.test('Alt and an arrow move the row in focus, and keep it there', async () => {
    await x.evaluate(`document.querySelectorAll('.item .item-main')[2].focus()`);
    for (let i = 0; i < 2; i++) await x.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38, modifiers: 1 });
    await sleep(300);
    assert.deepEqual(await names(), [one, two, three]);
    assert.equal(await x.evaluate(`document.activeElement.querySelector('.who-name').textContent`), one);
    assert.deepEqual(await kept(), keys);
  });

  await t.test('two plain clicks still switch', async () => {
    const p = await at(1);
    for (let i = 0; i < 2; i++) { await mouse('mousePressed', p); await mouse('mouseReleased', p); }
    await x.waitFor(`document.querySelector('.item.on .who-name').textContent === ${JSON.stringify(two)}`);
    await x.reload();
    assert.deepEqual(await names(), [one, two, three]);
  });
  await t.test('a folded list opens when a row is dragged, or moved with the keyboard', async () => {
    for (const name of ['Dee', 'Eli', 'Fay', 'Gus', 'Hal', 'Ivy']) await x.ok({ type: 'COASTER_ADD_ACCOUNT', generate: true, name });
    const all = await kept();
    const last = all[8];
    for (const [active, from] of [[all[0], 1], [last, 0], [last, 4]]) {
      await x.ok({ type: 'COASTER_REORDER_ACCOUNTS', pubkeys: all });
      await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: active });
      await x.reload();
      const shown = await x.evaluate(`[...document.querySelectorAll('.item')].map((e) => e.dataset.pubkey)`);
      assert.equal(shown.length, 5);
      // Down by two rows' worth from where it was, wherever opening the list put it.
      const p = await at(from);
      const row = (await tops())[from];
      await mouse('mousePressed', p);
      for (const by of [4, 10, 20, 30]) { await mouse('mouseMoved', [p[0], p[1] + by]); await sleep(20); }
      await sleep(60);
      const [count, top] = await x.evaluate(`[document.querySelectorAll('.item').length, Math.round(document.querySelector('.item.dragging').getBoundingClientRect().top)]`);
      assert.equal(count, 9);
      assert.ok(Math.abs(top - row - 30) <= 2, 'the row left the pointer: ' + [row, top]);
      const end = await x.evaluate(`(() => { const r = document.querySelectorAll('.item:not(.dragging)')[5].getBoundingClientRect(); return [r.left + 60, r.bottom - 4]; })()`);
      await mouse('mouseMoved', end);
      await sleep(60);
      if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'drag-folded.png', { width: 360, height: 640 });
      await mouse('mouseReleased', end);
      await sleep(350);
      const rest = all.filter((pk) => pk !== shown[from]);
      assert.deepEqual(await kept(), [...rest.slice(0, 6), shown[from], ...rest.slice(6)]);
    }
    await x.ok({ type: 'COASTER_REORDER_ACCOUNTS', pubkeys: all });
    await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: all[0] });
    await x.reload();
    await x.evaluate(`document.querySelectorAll('.item .item-main')[4].focus()`);
    await x.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, modifiers: 1 });
    await sleep(300);
    assert.deepEqual(await kept(), [...all.slice(0, 4), all[5], all[4], ...all.slice(6)]);
    assert.equal(await x.evaluate(`document.activeElement.closest('.item').dataset.pubkey`), all[4]);
  });
  assert.deepEqual(x.errors, []);
});
