'use strict';
// About, behind the logo at the foot of every tab.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');

test('About', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.reload();
  await x.front();
  await x.size();
  for (const tab of ['Sites', 'Activity', 'Wallet', 'Accounts']) {
    await x.press(tab, '.tabs');
    await x.evaluate(`document.querySelector('#view > button.lockup').focus()`);
    await x.evaluate(`document.activeElement.click()`);
    const said = await x.evaluate(`document.querySelector('.sheet .about-page').innerText`);
    assert.ok(said.includes('Version ' + require('../manifest.json').version), tab);
    if (tab !== 'Accounts') await x.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    if (tab !== 'Accounts') assert.equal(await x.evaluate(`document.activeElement.matches('#view > .lockup')`), true, 'focus did not come back');
  }
  await sleep(300);
  if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'about.png', { width: 360, height: 640 });
  assert.deepEqual(await x.evaluate(`[...document.querySelectorAll('.about-page a')].map((a) => [a.host + a.pathname, a.target, a.rel])`), [
    ['njump.me/npub1aeh2zw4elewy5682lxc6xnlqzjnxksq303gwu2npfaxd49vmde6qcq4nwx', '_blank', 'noopener noreferrer'],
    ['sidecar.top/coaster', '_blank', 'noopener noreferrer'],
    ['github.com/dmnyc/coaster', '_blank', 'noopener noreferrer'],
    ['sidecar.top/support', '_blank', 'noopener noreferrer'],
    ['sidecar.top/', '_blank', 'noopener noreferrer'],
  ]);
  assert.equal(await x.evaluate(`getComputedStyle(document.querySelector('.about-page')).borderTopWidth`), '0px', 'it took the approval card’s line');
  // "by Sidecar" is at the foot, below everything else, and in view without scrolling.
  const [by, links, body] = await x.evaluate(`['.about-page .byline', '.about-links', '.sheet-body'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; })`);
  assert.ok(by.top > links.bottom && by.bottom <= body.bottom && body.bottom - by.bottom < 40, JSON.stringify([by, links, body]));
  assert.deepEqual(x.errors, []);
});
