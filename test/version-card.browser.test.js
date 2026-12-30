'use strict';
// The card after an update: shown for an update only, on every tab, until it is closed or read.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startWithSites, sleep, PIN } = require('./helpers/sites.js');

const NOW = require('../manifest.json').version;

test('the card after an update', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.reload();
  await x.front();
  await x.waitFor(`!!document.querySelector('#view')`);
  const installed = async (details) => { await x.worker(`chrome.runtime.onInstalled.dispatch(${JSON.stringify(details)}); 0`); await sleep(300); };
  const cards = () => x.evaluate(`document.querySelectorAll('.news').length`);
  const again = async () => { await x.reload(); await x.waitFor(`!!document.querySelector('#view .view-body')`); };

  await t.test('nothing for going back to an older version, or for a browser update', async () => {
    await installed({ reason: 'update', previousVersion: '99.0.0' });
    await installed({ reason: 'update', previousVersion: NOW });
    await installed({ reason: 'chrome_update' });
    assert.equal(await cards(), 0);
    await again();
    assert.equal(await cards(), 0);
  });

  await t.test('an update shows it at the top of every tab, and it is still there next time', async () => {
    await installed({ reason: 'update', previousVersion: '0.9.0' });
    assert.equal(await cards(), 1, 'a panel already open shows it too');
    await again();
    for (const tab of await x.evaluate(`[...document.querySelectorAll('.tabs [data-tab]')].map((b) => b.dataset.tab)`)) {
      await x.evaluate(`document.querySelector('.tabs [data-tab="${tab}"]').click()`);
      assert.equal(await x.evaluate(`document.querySelector('.view-body').firstElementChild.className`), 'news', tab);
      assert.equal(await cards(), 1, tab);
    }
    const seen = await x.evaluate(`(() => { const n = document.querySelector('.news'); return { title: n.querySelector('h2').textContent, body: n.querySelector('p').textContent, link: n.querySelector('a').href, wide: n.scrollWidth > n.clientWidth }; })()`);
    assert.deepEqual(seen, { title: 'Updated to ' + NOW, body: 'You were on 0.9.0.', link: 'https://sidecar.top/coaster/releases#v' + NOW, wide: false });
  });

  await t.test('the version you came from and the link share a line in every language', async () => {
    const row = () => x.evaluate(`(() => { const n = document.querySelector('.news').getBoundingClientRect(), p = document.querySelector('.news p').getBoundingClientRect(), a = document.querySelector('.news a').getBoundingClientRect(); return { same: Math.abs(p.bottom - a.bottom) < 4, apart: Math.max(a.left - p.right, p.left - a.right), inside: Math.max(a.right, p.right) <= n.right - 10 && Math.min(a.left, p.left) >= n.left + 10 && a.bottom <= n.bottom - 8 }; })()`);
    const say = ([from, link], dir) => x.evaluate(`(() => { document.documentElement.dir = '${dir}'; const n = document.querySelector('.news'); n.querySelector('p').textContent = ${JSON.stringify(from)}; n.querySelector('a').textContent = ${JSON.stringify(link)}; })()`);
    const was = await x.evaluate(`(() => { const n = document.querySelector('.news'); return [n.querySelector('p').textContent, n.querySelector('a').textContent]; })()`);
    for (const width of [320, 360]) {
      await x.size({ width, height: 740 });
      const en = await row();
      assert.ok(en.same && en.apart >= 12 && en.inside, width + ' ' + JSON.stringify(en));
      for (const file of fs.readdirSync(path.join(__dirname, '../locales')).filter((f) => f !== 'en-GB.json')) {
        const words = require('../locales/' + file);
        await say([words['You were on {{version}}.'].replace('{{version}}', '1.2.10'), words['What’s new →']], /^(ar|fa|he|ur)\./.test(file) ? 'rtl' : 'ltr');
        const at = await row();
        assert.ok(at.same && at.apart >= 12 && at.inside, file + ' at ' + width + ' ' + JSON.stringify(at));
      }
      await say(was, 'ltr');
    }
  });

  await t.test('it waits behind the lock', async () => {
    await x.ok({ type: 'COASTER_LOCK' });
    await x.waitFor(`!!document.querySelector('.unlock')`);
    assert.equal(await cards(), 0);
    await x.ok({ type: 'COASTER_UNLOCK', pin: PIN });
    await x.waitFor(`!!document.querySelector('.news')`);
  });

  if (process.env.SHOT) {
    for (const [name, settings] of [['dimmed', {}], ['blackout', { appearance: 'blackout' }], ['de', { appearance: 'dimmed', language: 'de' }], ['ar', { language: 'ar' }]]) {
      await x.ok({ type: 'COASTER_SET_SETTINGS', settings });
      await again();
      await sleep(400);
      await x.screenshot(process.env.SHOT + '-' + name + '.png');
    }
    await x.ok({ type: 'COASTER_SET_SETTINGS', settings: { language: 'auto' } });
    await again();
  }

  for (const [how, press] of [['closing it', `document.querySelector('.news button').click()`], ['reading the notes', `(() => { const a = document.querySelector('.news a'); a.addEventListener('click', (e) => e.preventDefault()); a.click(); })()`]]) {
    await t.test(how + ' puts it away for good', async () => {
      await installed({ reason: 'update', previousVersion: '0.9.0' });
      await x.waitFor(`!!document.querySelector('.news')`);
      await x.evaluate(press + '; 0');
      assert.equal(await cards(), 0);
      await sleep(200);
      await again();
      assert.equal(await cards(), 0);
    });
  }
});
