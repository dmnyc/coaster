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
  assert.equal((await names()).length, 2);
  await x.press('1 more account', '#view'); // a folded list cannot be dragged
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
    await x.press('1 more account', '#view');
    assert.deepEqual(await names(), [one, two, three]);
  });
  assert.deepEqual(x.errors, []);
});
