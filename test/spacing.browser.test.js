'use strict';
// The tabs, a site, an account and its key. See helpers/spacing.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { PIN } = require('./helpers/sites.js');
const { spacing } = require('./helpers/spacing.js');

test('text has room: tabs, sites and keys', { timeout: 90000 }, (t) => spacing(t, async ({ x, look, TOP, row, back, home, tap }) => {
  for (const tab of ['Accounts', 'Sites', 'Activity', 'Wallet']) { await x.press(tab, '.tabs'); await look(tab); }
  await x.press('Quick start with Rizful', '#view');
  await look('Rizful');
  await home();

  await x.press('Sites', '.tabs');
  await tap(`[...document.querySelectorAll('#view .item-main')].find((b) => b.textContent.includes('one.test'))`);
  await x.waitFor(`!!document.querySelector('.site-account')`);
  await look('a site, trusted');
  for (const level of ['Ask each time', 'Block']) {
    await tap(`[...document.querySelectorAll('.site-account .choice label')].find((l) => l.textContent === '${level}')`);
    await look('a site, ' + level);
  }
  await home();
  // A second account signed in to the same site.
  await x.worker(`addAuthorizedAccount('one.test', '${x.bea}')`);
  await x.ok({ type: 'COASTER_MOVE_SITE', host: 'one.test', pubkey: x.bea });
  await x.ok({ type: 'COASTER_SET_LEVEL', host: 'one.test', pubkey: x.me, level: 'trusted' });
  await x.press('Accounts', '.tabs');
  await x.press('Sites', '.tabs');
  await tap(`[...document.querySelectorAll('#view .item-main')].find((b) => b.textContent.includes('one.test'))`);
  await x.waitFor(`document.querySelectorAll('.site-account').length === 2`);
  await look('a site, two accounts');
  assert.ok(await x.evaluate(`document.querySelector('${TOP}').innerText.includes('More than one account')`));
  await tap(`[...document.querySelectorAll('${TOP} .menu .option')].find((b) => b.textContent.includes('Tester'))`);
  await x.waitFor(`document.querySelector('${TOP}').innerText.includes('To finish, sign out')`);
  await look('a site, moved');
  await x.evaluate(`document.querySelector('${TOP} .sheet-body').scrollTop = 9999`);
  await look('a site, two accounts, the end');
  await home();
  await x.ok({ type: 'COASTER_MOVE_SITE', host: 'one.test', pubkey: x.me });

  await x.press('Accounts', '.tabs');
  await x.evaluate(`document.querySelector('.item .item-actions .icon-btn').click()`);
  await look('an account');
  const rows = await x.evaluate(`[...document.querySelectorAll('${TOP} button.row-link')].map((b) => b.querySelector('.row-link-label').textContent)`);
  for (const label of rows) { await row(label); await look('an account, ' + label); await back(); }
  for (const kind of ['nsec', 'ncryptsec']) {
    await row('Back up key');
    await x.evaluate(`[...document.querySelectorAll('${TOP} .choice label')].find((l) => l.textContent === '${kind}').click()`);
    await look('back up, ' + kind);
    await x.evaluate(`document.querySelectorAll('${TOP} form input').forEach((i, n) => { i.value = n === 2 ? '${PIN}' : 'long password'; })`);
    await x.press('Show key', TOP);
    await x.waitFor(`!!document.querySelector('${TOP} .secret-text')`, 20000);
    await look('back up, shown, ' + kind);
    await back();
  }
  await home();
}));
