'use strict';
// Changing tab: the header stays as it is, pictures already loaded do not fade in again, and one
// line travels to the tab picked.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, startRelay, sleep } = require('./helpers/sites.js');
const { png } = require('./helpers/png.js');
const { _internals } = require('./helpers/real-extension.js');

test('changing tab', { timeout: 60000 }, async (t) => {
  const pictures = await startRelay({ tls: _internals.localCert(), http: (q, r) => { r.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }); r.end(png()); } });
  t.after(() => pictures.close());
  let x;
  try { x = await startWithSites({ hosts: `MAP pics.test 127.0.0.1:${pictures.port}` }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  x.put({ kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [], content: JSON.stringify({ name: 'Me', picture: 'https://pics.test/me.png' }) }, 'me');
  await x.reload();
  await x.front();
  await x.waitFor(`document.querySelector('.top .avatar img') && document.querySelector('.item .avatar img')`, 20000);
  await sleep(1500); // the profile refresh redraws the panel once more
  const click = (label) => `[...document.querySelectorAll('.tabs button')].find((b) => b.textContent === '${label}').click()`;

  await t.test('the picture at the top is not touched', async () => {
    await x.evaluate(`document.querySelector('.top .avatar img').mine = true`);
    for (const tab of ['Sites', 'Activity', 'Wallet', 'Accounts']) {
      await x.evaluate(click(tab));
      assert.equal(await x.evaluate(`document.querySelector('.tabs [aria-current]').textContent`), tab);
      assert.equal(await x.evaluate(`document.querySelectorAll('.tabs [aria-current]').length`), 1);
      assert.equal(await x.evaluate(`document.querySelector('.top .avatar img').mine`), true, tab);
    }
  });

  await t.test('a picture already seen is back at once, without a fade', async () => {
    await x.evaluate(click('Sites'));
    assert.deepEqual(await x.evaluate(`(() => { ${click('Accounts')}; const i = document.querySelector('.item .avatar img'); return [!!i, i ? i.getAnimations().length : -1]; })()`), [true, 0]);
  });

  await t.test('one line slides to the word picked, and is simply there after a redraw', async () => {
    const off = () => x.evaluate(`(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.tabs [aria-current]')); const w = r.getBoundingClientRect(), l = document.querySelector('.tab-line').getBoundingClientRect(); return Math.max(Math.abs(w.left - l.left), Math.abs(w.width - l.width)); })()`);
    await sleep(400); // the last click's slide
    assert.ok(await off() < 1);
    await x.evaluate(`document.querySelector('.tab-line').mine = true; ${click('Wallet')}`);
    assert.ok(await x.evaluate(`document.querySelector('.tab-line').getAnimations().length`) > 0, 'it jumped');
    await sleep(400);
    assert.ok(await off() < 1);
    assert.equal(await x.evaluate(`document.querySelector('.tab-line').mine`), true);
    await x.reload();
    await x.waitFor(`document.querySelector('.tab-line')?.style.width`);
    assert.equal(await x.evaluate(`document.querySelector('.tab-line').getAnimations().length`), 0);
    assert.ok(await off() < 1);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'tabs.png', { width: 360, height: 640 });
  });
  assert.deepEqual(x.errors, []);
});
