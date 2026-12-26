'use strict';
// Pasting a key: what shows while its profile is looked for, and that one slow relay does not
// hold back a profile another relay already sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep, SK } = require('./helpers/sites.js');

test('looking up the profile of a pasted key', { timeout: 60000 }, async (t) => {
  let x;
  // The relay list takes four seconds, the profile a little under one.
  const delayMs = (filters) => (filters[0].kinds.includes(10002) ? 4000 : 800);
  try { x = await startWithSites({ relayOptions: { delayMs } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.reload();
  const paste = async (key) => {
    await x.press('Add account', '#view');
    await x.evaluate(`[...document.querySelectorAll('.sheet .choices button')].find((b) => b.textContent.startsWith('Import a key')).click()`);
    await x.evaluate(`document.querySelector('.sheet:last-child input').value = '${key}'`);
    await x.press('Continue', '.sheet:last-child');
    await x.waitFor(`!!document.querySelector('.person')`);
  };
  const says = () => x.evaluate(`document.querySelector('.lookup').textContent`);
  const waiting = () => x.evaluate(`[document.querySelector('.halo.looking'), document.querySelector('.placeholder')].map((e) => !!e && e.getAnimations({ subtree: true }).some((a) => a.playState === 'running'))`);

  await t.test('moving between browser tabs leaves the account list alone', async () => {
    await x.openPage('https://two.test/');
    await sleep(400);
    await x.front();
    await sleep(400);
    assert.equal(await x.evaluate(`document.querySelectorAll('.view-body .item').length`), 1);
  });

  await t.test('a profile shows as soon as one relay has it', async () => {
    x.put({ kind: 0, created_at: 1700000000, tags: [], content: JSON.stringify({ name: 'Bea at the bar' }) }, 'bea');
    const start = Date.now();
    await paste(SK.bea);
    assert.deepEqual(await waiting(), [true, true]);
    assert.equal(await says(), 'Looking for its profile…');
    await x.size();
    const place = () => x.evaluate(`(() => { const r = document.querySelector('.halo').getBoundingClientRect(); return [r.width === r.height, document.querySelector('.sheet:last-child .primary').getBoundingClientRect().top]; })()`);
    await x.waitFor(`document.querySelector('.sheet:last-child .box').getAnimations().every((a) => a.playState === 'finished')`);
    const before = await place();
    assert.equal(before[0], true, 'the ring is not round');
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'wait.png', { width: 360, height: 640 });
    await x.waitFor(`document.querySelector('.person h2').textContent === 'Bea at the bar'`);
    assert.ok(Date.now() - start < 3500, 'it waited for the slow relay list');
    assert.deepEqual(await waiting(), [false, false]);
    assert.equal(await says(), '');
    await x.size();
    const after = await place();
    assert.ok(Math.abs(after[1] - before[1]) < 1, 'the button moved when the profile arrived: ' + before[1] + ' to ' + after[1]);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'found.png', { width: 360, height: 640 });
    await x.press('Add this account', '.sheet:last-child');
    await x.waitFor(`!document.querySelector('.sheet')`);
    assert.equal((await x.ok({ type: 'COASTER_GET_STATE' })).accounts.find((a) => a.pubkey === x.bea).name, 'Bea at the bar');
  });

  await t.test('with no profile it says so, and stops', async () => {
    await paste(SK.cal);
    await x.waitFor(`/Still looking/.test(document.querySelector('.lookup').textContent)`);
    assert.deepEqual(await waiting(), [true, true]);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'slow.png', { width: 360, height: 640 });
    await x.waitFor(`/No profile found/.test(document.querySelector('.lookup').textContent)`, 12000);
    assert.deepEqual(await waiting(), [false, false]);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'none.png', { width: 360, height: 640 });
  });

  await t.test('a key copied from a sheet in pieces is one key', async () => {
    await x.evaluate('CoasterUI.closeSheets()');
    await paste(SK.cal.slice(0, 20) + ' ' + SK.cal.slice(20) + ' ');
  });

  await t.test('a button shows it is working', async () => {
    await x.evaluate(`document.querySelector('.sheet:last-child form').replaceWith(CoasterUI.form({ fields: [], submit: 'Slow', action: () => new Promise((r) => { window.__end = r; }) }))`);
    await x.press('Slow', '.sheet:last-child');
    await sleep(500);
    const busy = () => x.evaluate(`(() => { const b = document.querySelector('.sheet:last-child form .primary'); return [b.getAttribute('aria-busy'), getComputedStyle(b).color, getComputedStyle(b, '::after').opacity]; })()`);
    assert.deepEqual(await busy(), ['true', 'rgba(0, 0, 0, 0)', '1']);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'busy.png', { width: 360, height: 640 });
    await x.evaluate('window.__end(), 0');
    await x.waitFor(`!document.querySelector('.sheet:last-child form .primary').hasAttribute('aria-busy')`);
  });
});
