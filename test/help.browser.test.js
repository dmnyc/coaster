'use strict';
// The guide, behind the "i" at the top of the panel.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startWithSites, sleep } = require('./helpers/sites.js');

test('help', { timeout: 90000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.reload();
  await x.front();
  await x.size();
  const url = 'chrome-extension://' + x.extId + '/help.html';
  const tabs = () => x.evaluate(`chrome.tabs.query({}).then((all) => all.filter((t) => (t.url || t.pendingUrl || '').startsWith('${url}')).map((t) => t.id))`);
  const press = () => x.evaluate(`document.querySelector('.top .icon-btn:has(.icon-info)').click()`);
  const read = async (lang, mode) => {
    await x.ok({ type: 'COASTER_SET_SETTINGS', settings: { language: lang } });
    await x.evaluate(`localStorage.setItem('coaster_mode', '${mode || 'dimmed'}')`);
    const page = await x.openPage(url);
    for (let i = 0; i < 50 && !(await page.evaluate(`!!document.querySelector('.help footer')`)); i++) await sleep(100);
    return page;
  };

  await t.test('opens in a tab, and in the same one the next time', async () => {
    await press();
    await sleep(800);
    const first = await tabs();
    assert.equal(first.length, 1);
    await x.front();
    await press();
    await sleep(800);
    assert.deepEqual(await tabs(), first);
    await x.evaluate(`chrome.tabs.remove(${first[0]})`);
    await press();
    await sleep(800);
    assert.equal((await tabs()).length, 1, 'closed, it did not open again');
  });

  await t.test('names the panel’s own buttons, and every link leads somewhere', async () => {
    const page = await read('en');
    const text = await page.evaluate(`document.querySelector('main').innerText`);
    assert.doesNotMatch(text, /\{\{/);
    assert.match(text, /then press Reload client window\./);
    const tries = /MAX_UNLOCK_FAILS = (\d+)/.exec(fs.readFileSync(path.join(__dirname, '..', 'lock.js'), 'utf8'))[1];
    assert.ok(text.includes(`After ${tries} wrong tries`), 'the number of tries is not the one in lock.js');
    assert.ok(await page.evaluate(`[...document.querySelectorAll('nav a')].every((a) => document.getElementById(a.hash.slice(1)))`));
    assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('section a, footer a')].map((a) => a.href)`),
      ['https://sidecar.top/coaster/apps?lang=en', 'https://sidecar.top/coaster/wallets?lang=en', 'https://sidecar.top/coaster/feedback', 'https://sidecar.top/']);
    assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('section p')).userSelect`), 'text');
    assert.deepEqual(await page.evaluate(`Promise.all([...document.querySelectorAll('.picture')].map((i) => i.decode().then(() => i.naturalWidth * i.height === i.naturalHeight * i.width || Math.abs(i.naturalWidth / i.naturalHeight - i.width / i.height) < .01)))`), [true, true, true]);
    assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('.family [role=img]')].map((e) => e.getAttribute('aria-label'))`), ['Coaster', 'Sidecar']);
    await page.close();
  });

  for (const [lang, mode] of [['en'], ['en', 'blackout'], ['ar'], ['de'], ['ja']]) {
    await t.test(`fits wide and narrow: ${lang} ${mode || ''}`, async () => {
      const page = await read(lang, mode);
      assert.equal(await page.evaluate('document.documentElement.dir'), lang === 'ar' ? 'rtl' : 'ltr');
      for (const width of [1200, 360]) {
        await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        await sleep(200);
        assert.ok(await page.evaluate(`document.documentElement.scrollWidth <= innerWidth`), `wider than ${width}`);
        if (process.env.SHOTS) {
          const height = await page.evaluate('document.documentElement.scrollHeight');
          await page.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
          const { data } = await page.cdp('Page.captureScreenshot', { format: 'png' });
          fs.writeFileSync(`${process.env.SHOTS}help-${lang}${mode ? '-' + mode : ''}-${width}.png`, Buffer.from(data, 'base64'));
        }
      }
      await page.close();
    });
  }
  assert.deepEqual(x.errors, []);
});
