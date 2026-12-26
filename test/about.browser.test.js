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
    ['jumble.social/users/npub1aeh2zw4elewy5682lxc6xnlqzjnxksq303gwu2npfaxd49vmde6qcq4nwx', '_blank', 'noopener noreferrer'],
    ['mempool.space/block/981174', '_blank', 'noopener noreferrer'],
    ['sidecar.top/coaster', '_blank', 'noopener noreferrer'],
    ['github.com/dmnyc/coaster', '_blank', 'noopener noreferrer'],
    ['sidecar.top/coaster/feedback', '_blank', 'noopener noreferrer'],
    ['sidecar.top/', '_blank', 'noopener noreferrer'],
  ]);
  assert.equal(await x.evaluate(`getComputedStyle(document.querySelector('.about-page')).borderTopWidth`), '0px', 'it took the approval card’s line');
  // "by Sidecar" is at the foot, below everything but Close, and in view without scrolling.
  const [by, links, end] = await x.evaluate(`['.about-page .byline', '.about-links', '.card-close'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; })`);
  assert.ok(by.top > links.bottom && by.bottom <= end.top && end.bottom < 640, JSON.stringify([by, links, end]));
  // The creator's name is the one on their profile, once a relay has it, and the commit follows the version.
  const creator = () => x.evaluate(`document.querySelector('.about-page a[href*="jumble"]').textContent`);
  assert.equal(await creator(), '@The Daniel');
  await x.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  await x.evaluate(`{ window.CoasterProfiles.nameFor = () => '@Dr. The Daniel'; self.COASTER_COMMIT = 'abcdef12'; document.querySelector('#view > button.lockup').click(); } 0`);
  await x.waitFor(`document.querySelectorAll('.about-page').length === 1 && document.querySelector('.about-page').innerText.includes('(abcdef12)')`);
  assert.equal(await creator(), '@Dr. The Daniel');
  assert.ok((await x.evaluate(`document.querySelector('.about-page').innerText`)).includes('Established at block 981174'));
  if (process.env.SHOTS) { await sleep(300); await x.screenshot(process.env.SHOTS + 'about-name.png', { width: 360, height: 640 }); }
  assert.deepEqual(x.errors, []);
});
