'use strict';
// Where to find apps and wallets: Sidecar's lists, which open in a tab of their own.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites } = require('./helpers/sites.js');

test('links to apps and wallets', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  const one = await x.openPage('https://one.test/');
  await x.reload();
  await x.front();
  await x.size();
  const opens = async (label) => {
    await x.evaluate('window.__opened = null; chrome.tabs.create = (o) => { window.__opened = o.url; }');
    await x.press(label, '#view');
    return x.evaluate('window.__opened');
  };
  const shot = async (n) => { if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + n + '.png', { width: 360, height: 640 }); };
  await x.press('Sites', '.tabs');
  assert.equal(await opens('Find Nostr apps'), 'https://sidecar.top/coaster/apps?lang=en');
  await shot('empty');
  await x.press('Wallet', '.tabs');
  assert.equal(await opens('Find a wallet'), 'https://sidecar.top/coaster/wallets?lang=en');
  await x.evaluate(`document.querySelector('#view').scrollTop = 9999`);
  await shot('wallet');
  await x.signIn(one);
  await x.gone();
  await x.press('Sites', '.tabs');
  await x.waitFor(`!!document.querySelector('#view .item')`);
  assert.equal(await opens('Find Nostr apps'), 'https://sidecar.top/coaster/apps?lang=en'); // still there once there are sites
  await shot('sites');
  // The same quiet button under Activity asks before it erases the list.
  await x.press('Activity', '.tabs');
  await x.press('Clear activity', '#view');
  await shot('clear');
  await x.press('Cancel', '.sheet');
  assert.ok(await x.evaluate(`document.querySelectorAll('#view .item').length`) > 0);
  await x.press('Clear activity', '#view');
  await x.press('Clear activity', '.sheet');
  await x.waitFor(`document.querySelector('#view').innerText.includes('Nothing yet')`);
  assert.deepEqual(x.errors, []);
});
