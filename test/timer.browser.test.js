'use strict';
// The bar along the bottom while a site signs without asking, as in Sidecar.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep, SK } = require('./helpers/sites.js');

test('the 30-minute timer', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  const one = await x.openPage('https://one.test/');
  await x.reload();
  await x.front();
  await x.size();
  await x.signIn(one);
  const shot = async (n) => { if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + n + '.png', { width: 360, height: 640 }); };
  const note = (n) => `window.nostr.signEvent({ kind: 1, created_at: ${Math.floor(Date.now() / 1000)}, tags: [], content: 'Hello ${n}' })`;
  const bar = () => x.evaluate(`document.querySelector('#timer').hidden ? '' : document.querySelector('#timer').innerText.replace(/\\s+/g, ' ')`);
  const press = (act) => x.evaluate(`document.querySelector('#timer > .timer-row [data-act="${act}"]').click()`);
  const box = (q) => x.evaluate(`(() => { const r = document.querySelector('${q}').getBoundingClientRect(); return [r.top, r.bottom, innerHeight].map(Math.round); })()`);
  const running = async () => (await x.ok({ type: 'COASTER_GET_RELAX' })).length;
  const grant = (host, minutes, of = x.me) => x.worker(`SidecarRelax.grant('${host}', '${of}', ${minutes * 60000}).then(syncRelaxBadge)`);

  await t.test('taking the offer on a card starts it, and the clock runs', async () => {
    assert.equal(await bar(), '');
    let a = await x.ask(one, note(1)); await x.card(); await x.press('Sign'); await a(); await x.gone();
    a = await x.ask(one, note(2)); await x.card();
    await x.press('Keep signing as Tester for 30 minutes');
    await a(); await x.gone();
    await x.waitFor(`/^Tester · one\\.test (30:00|29:5\\d)$/.test(document.querySelector('#timer').innerText.replace(/\\s+/g, ' ').trim())`);
    const first = await bar();
    await x.waitFor(`document.querySelector('#timer').innerText.replace(/\\s+/g, ' ') !== ${JSON.stringify(first)}`, 3000);
    assert.match(await x.evaluate(`document.querySelector('#timer').getAttribute('aria-label')`), /^Signing on one\.test as Tester without asking, 30 more minutes$/);
    assert.ok((await (await x.ask(one, note(3)))()).ok, 'it still asks');
  });

  await t.test('it is at the foot of every page, and covers nothing', async () => {
    await sleep(3500); // the toast
    const [top, bottom, win] = await box('#timer');
    assert.ok(bottom === win && win - top < 70, [top, bottom, win].join());
    assert.equal((await box('#app'))[1], top);
    await shot('main');
    for (const page of ['Settings']) {
      await x.evaluate(`document.querySelector('[aria-label="${page}"]').click()`);
      await x.waitFor(`!!document.querySelector('.sheet')`);
      assert.equal((await box('.sheet'))[1], top);
      assert.equal(await x.evaluate(`document.elementFromPoint(180, innerHeight - 10).closest('#timer') !== null`), true);
      await shot('settings');
      await x.evaluate('CoasterUI.closeSheets()');
    }
  });

  await t.test('an approval covers it', async () => {
    const a = await x.ask(one, `window.nostr.signEvent({ kind: 5, created_at: ${Math.floor(Date.now() / 1000)}, tags: [['e', '${'ab'.repeat(32)}']], content: '' })`);
    await x.card();
    assert.deepEqual(await x.evaluate(`[document.querySelector('#timer').inert, !!document.elementFromPoint(180, innerHeight - 10).closest('#timer')]`), [true, false]);
    await x.press('Reject'); await a(); await x.gone();
    assert.equal(await x.evaluate(`document.querySelector('#timer').inert`), false);
  });

  await t.test('Restart goes back to the start', async () => {
    await x.worker(`chrome.storage.session.get(SidecarRelax.STORAGE_KEY).then((s) => { const m = s[SidecarRelax.STORAGE_KEY]; for (const k of Object.keys(m)) m[k].exp -= 29.5 * 60000; return chrome.storage.session.set(s); }).then(syncRelaxBadge)`);
    await x.waitFor(`/ 00:/.test(document.querySelector('#timer').innerText.replace(/\\s+/g, ' ')) && !!document.querySelector('.timer-dot.low')`);
    await shot('low');
    await press('restart');
    await x.waitFor(`/(30:00|29:5\\d)/.test(document.querySelector('#timer').innerText)`);
  });

  await t.test('others are behind a count, each with its own End; the main End stops them all', async () => {
    await grant('a-rather-long-name-for-a-site.example.test', 10);
    await grant('three.test', 5);
    await x.waitFor(`(document.querySelector('.timer-more') || {}).textContent === '+2'`);
    const before = (await box('#app'))[1];
    await press('more');
    await x.waitFor(`document.querySelectorAll('.timer-list .timer-row').length === 2`);
    await sleep(100);
    assert.equal((await box('#app'))[1], before, 'the page moved');
    assert.equal(await x.evaluate(`document.querySelector('#timer').scrollWidth <= innerWidth && [...document.querySelectorAll('#timer .timer-btn, #timer .timer-time')].every((e) => e.getBoundingClientRect().right <= innerWidth - 11)`), true);
    assert.equal(await x.evaluate(`[...document.querySelectorAll('.timer-name')].every((e) => e.scrollWidth <= e.clientWidth)`), true, 'a long address cut a short name');
    await shot('list');
    await x.evaluate(`document.documentElement.dataset.mode = 'blackout'`);
    await shot('list-blackout');
    await x.evaluate(`delete document.documentElement.dataset.mode`);
    await x.evaluate(`document.querySelector('.timer-list .timer-row [data-act="end"]').click()`);
    await x.waitFor(`(document.querySelector('.timer-more') || {}).textContent === '+1' && document.querySelectorAll('.timer-list .timer-row').length === 1`);
    await x.evaluate(`document.querySelector('#view').click()`);
    await x.waitFor(`!document.querySelector('.timer-list')`);
    await press('end');
    await x.waitFor(`document.querySelector('#timer').hidden`);
    assert.equal(await running(), 0);
    const [, bottom, win] = await box('#app');
    assert.equal(bottom, win);
  });

  await t.test('it goes when time is up, on locking, and when another account is picked', async () => {
    await grant('one.test', 0.05);
    await x.waitFor(`!document.querySelector('#timer').hidden`);
    await x.waitFor(`document.querySelector('#timer').hidden`, 6000);
    await grant('one.test', 30);
    await x.waitFor(`!document.querySelector('#timer').hidden`);
    await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.bea });
    await x.waitFor(`document.querySelector('#timer').hidden`);
    await grant('one.test', 30);
    await x.waitFor(`!document.querySelector('#timer').hidden`);
    await x.ok({ type: 'COASTER_LOCK' });
    await x.waitFor(`document.querySelector('#timer').hidden && !!document.querySelector('.unlock')`);
  });
  assert.deepEqual(x.errors, []);
});
