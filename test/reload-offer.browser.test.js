'use strict';
// After a switch, one tap reloads the site in front, so it asks again and gets the new account.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep, SK } = require('./helpers/sites.js');

test('reloading the site after a switch', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
  const one = await x.openPage('https://one.test/');
  await x.reload();
  await x.front();
  await x.signIn(one);
  await x.gone();
  // Here the panel is a tab of its own, so it is told which site is in front.
  const inFront = (url) => x.evaluate(`{ window.realQuery ||= chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = () => ${url ? `realQuery({ url: '${url}' })` : 'Promise.resolve([])'}; } 0`);
  const offered = `!document.querySelector('.offer-reload').hidden`;
  const switchTo = async (name) => {
    await x.evaluate(`document.querySelector('.pill').click()`);
    await x.evaluate(`{ const b = [...document.querySelectorAll('.switcher .option')].find((e) => e.textContent.includes('${name}')); b.click(); b.click(); } 0`);
    await x.waitFor(`document.querySelector('.pill-name').textContent === '${name}'`);
  };

  await t.test('no offer for a tab with no site signed in', async () => {
    await inFront('');
    await switchTo('Bea');
    await sleep(500);
    assert.equal(await x.evaluate(offered), false);
    await switchTo('Tester');
  });

  await t.test('the button reloads the site, which then signs in as the new account', async () => {
    await inFront('https://one.test/*');
    await one.evaluate('window.before = true');
    await switchTo('Bea');
    await x.waitFor(offered);
    if (process.env.SHOTS) { await sleep(300); await x.screenshot(process.env.SHOTS + 'reload.png', { width: 360, height: 480 }); }
    assert.equal(await one.evaluate('window.before === true'), true, 'it reloaded unasked');
    await x.press('Reload client window', '.offer-reload');
    assert.equal(await x.evaluate(offered), false);
    let fresh = false;
    for (let i = 0; i < 50 && !fresh; i++) { await sleep(200); fresh = await one.evaluate(`window.before === undefined && document.readyState === 'complete' && !!window.nostr`).catch(() => false); }
    assert.ok(fresh, 'the site did not reload');
    assert.equal(await x.signIn(one), x.bea);
    await x.gone();
  });

  await t.test('moving a site to another account says how to change there, and offers the reload', async () => {
    const moveTo = async (name) => {
      await x.press('Sites', '.tabs');
      await x.waitFor(`[...document.querySelectorAll('#view .item-main')].some((b) => b.textContent.includes('one.test'))`);
      await x.evaluate(`[...document.querySelectorAll('#view .item-main')].find((b) => b.textContent.includes('one.test')).click()`);
      await x.waitFor(`!!document.querySelector('.moved')`);
      assert.equal(await x.evaluate(`document.querySelector('.reload-site').hidden`), true, 'nothing to reload before a change');
      await x.evaluate(`[...document.querySelector('.moved').previousElementSibling.querySelectorAll('.option')].find((b) => b.textContent.includes('${name}')).click()`);
      await x.waitFor(`document.querySelector('.moved').textContent === 'On one.test, switch to ${name} or sign in with it. Some sites only need a reload.'`);
    };
    await inFront('https://one.test/*');
    await one.evaluate('window.before = true');
    await moveTo('Tester');
    await x.waitFor(`!document.querySelector('.reload-site').hidden`);
    if (process.env.SHOTS) { await sleep(300); await x.screenshot(process.env.SHOTS + 'moved.png', { width: 360, height: 640 }); }
    await x.press('Reload client window', '.reload-site');
    assert.equal(await x.evaluate(`document.querySelector('.reload-site').hidden`), true);
    let fresh = false;
    for (let i = 0; i < 50 && !fresh; i++) { await sleep(200); fresh = await one.evaluate(`window.before === undefined && document.readyState === 'complete' && !!window.nostr`).catch(() => false); }
    assert.ok(fresh, 'the site did not reload');
    assert.equal(await x.signIn(one), x.me);
    await x.gone();
    // With another site in front there is nothing here to reload.
    await x.reload();
    await inFront('');
    await moveTo('Bea');
    await sleep(300);
    assert.equal(await x.evaluate(`document.querySelector('.reload-site').hidden`), true);
    await x.reload();
    await inFront('https://one.test/*');
  });

  await t.test('it can be dismissed, and locking takes it away', async () => {
    await switchTo('Tester');
    await x.waitFor(offered);
    await x.evaluate(`document.querySelector('.offer-reload .icon-btn').click()`);
    assert.equal(await x.evaluate(offered), false);
    await switchTo('Bea');
    await x.waitFor(offered);
    await x.evaluate(`document.querySelector('.top .icon-btn:has(.icon-lock)').click()`);
    await x.waitFor(`!!document.querySelector('.unlock')`);
    await x.reload();
    assert.equal(await x.evaluate(`!!document.querySelector('.offer-reload:not([hidden])')`), false);
  });
  assert.deepEqual(x.errors, []);
});
