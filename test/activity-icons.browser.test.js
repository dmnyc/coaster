'use strict';
// Every row in Activity starts with the icon for what it did.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites } = require('./helpers/sites.js');

test('Activity rows have their icons', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  const sign = (kind) => ({ method: 'signEvent', kind });
  const rows = [
    [{ method: 'getPublicKey' }, 'key'], [{ method: 'getRelays' }, 'wifi'],
    [{ method: 'nip44.encrypt' }, 'lock'], [{ method: 'nip04.decrypt' }, 'unlock'],
    [{ method: 'webln.sendPayment', amountSats: 21 }, 'zap'], [{ method: 'signEvent', kind: null, rejected: 'no kind' }, 'warn'],
    [sign(22242), 'tower'], [sign(24242), 'flower'], [sign(1), 'feather'], [sign(7), 'heart'], [sign(6), 'repeat'],
    [sign(0), 'userCheck'], [sign(3), 'accounts'], [sign(27235), 'globe'], [sign(54321), 'feather'], [{ method: 'something.new' }, 'feather'],
  ];
  const log = rows.map(([e]) => ({ ts: Date.now() - 120000, host: 'one.test', pubkey: x.me, ...(e.method === 'signEvent' && !e.rejected ? { id: 'ab'.repeat(32) } : {}), ...e }));
  await x.worker(`chrome.storage.local.set({ [ACTIVITY_KEY]: ${JSON.stringify(log)} })`);
  await x.reload();
  await x.front();
  await x.size();
  await x.press('Activity', '.tabs');
  await x.waitFor(`document.querySelectorAll('#view .item').length === ${rows.length}`);
  assert.deepEqual(await x.evaluate(`[...document.querySelectorAll('#view .item .item-main > .icon')].map((s) => s.getAttribute('class').replace('icon icon-', ''))`), rows.map((r) => r[1]));
  // Every drawing there is, on its own canvas: a path that is not one draws nothing.
  const names = await x.evaluate(`[...new Set([...Array(40000).keys()].map((k) => CoasterKinds.icon(k)))]`);
  assert.ok(names.length > 20);
  const bad = await x.evaluate(`${JSON.stringify(names)}.filter((n) => {
    const s = CoasterUI.icon(n); document.body.append(s);
    const b = s.firstChild.getBBox(), v = s.viewBox.baseVal; s.remove();
    return !(b.width > v.width / 3 && b.height > v.height / 3 && b.x >= v.x - 0.1 && b.y >= v.y - 0.1 && b.x + b.width <= v.x + v.width + 0.1 && b.y + b.height <= v.y + v.height + 0.1);
  })`);
  assert.deepEqual(bad, []);
  if (process.env.SHOTS) {
    await x.screenshot(process.env.SHOTS + 'dimmed.png', { width: 360, height: 1180 });
    await x.ok({ type: 'COASTER_SET_SETTINGS', settings: { mode: 'blackout' } });
    await x.evaluate(`document.documentElement.dataset.mode = 'blackout'`);
    await x.screenshot(process.env.SHOTS + 'blackout.png', { width: 360, height: 1180 });
  }
  assert.deepEqual(x.errors, []);
});
