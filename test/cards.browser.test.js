'use strict';
// Short choices and confirmations are cards over the panel; and picking another account on an approval.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep, PIN, SK } = require('./helpers/sites.js');

test('cards', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.reload();
  await x.front();
  await x.size();
  const TOP = '#sheets .sheet:last-child';
  const shown = () => x.evaluate(`[...document.querySelectorAll('.sheet')].filter((s) => getComputedStyle(s).visibility === 'visible').map((s) => (s.matches('.card-sheet') ? 'card: ' : 'page: ') + s.querySelector('h1').textContent)`);
  // A real press and release, each at a place on screen.
  const panel = await x.attachTarget((await x.targets()).find((i) => i.url.includes('sidepanel.html')).targetId);
  const mouse = (type, px, py) => panel.cdp('Input.dispatchMouseEvent', { type, x: px, y: py, button: 'left', clickCount: 1 });
  const outside = async () => { await mouse('mousePressed', 180, 6); await mouse('mouseReleased', 180, 6); };
  const escape = () => x.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  const settings = async (label) => {
    await x.evaluate(`document.querySelector('.icon-btn[title="Settings"]').click()`);
    await x.evaluate(`[...document.querySelectorAll('.sheet .row-link')].find((b) => b.textContent.startsWith('${label}')).click()`);
  };

  await t.test('one at a time, and back again', async () => {
    await x.press('Add account', '#view');
    assert.deepEqual(await shown(), ['card: Add account']);
    assert.equal(await x.evaluate(`document.querySelector('${TOP}').innerText.includes('multi-account')`), false, 'it says again what Coaster is');
    await x.evaluate(`(() => { const b = document.querySelectorAll('${TOP} .choices button')[1]; b.focus(); b.click(); })()`);
    assert.deepEqual(await shown(), ['card: Create a new account']);
    await x.press('Cancel', TOP);
    assert.deepEqual(await shown(), ['card: Add account']);
    assert.equal(await x.evaluate('document.activeElement.textContent'), 'Create a new account', 'focus did not come back');
    await x.press('Import a key', TOP);
    assert.deepEqual(await shown(), ['card: Import a key']);
    await escape();
    await x.press('Cancel', TOP);
    assert.deepEqual(await shown(), []);
  });

  await t.test('as in Sidecar, what is done to an account is a card, and Settings and relays are pages', async () => {
    await x.evaluate(`document.querySelector('#view .item .item-actions button').click()`);
    assert.match((await shown()).join(), /^card: /);
    await x.evaluate(`[...document.querySelectorAll('${TOP} .row-link')].find((b) => b.textContent.startsWith('Back up')).click()`);
    assert.deepEqual(await shown(), ['card: Back up private key']);
    await x.evaluate('CoasterUI.closeSheets()');
    for (const label of ['Export a vault', 'Restore a vault']) {
      await settings(label);
      assert.deepEqual(await shown(), ['page: Settings', 'card: ' + label]);
      await x.evaluate('CoasterUI.closeSheets()');
    }
    await settings('Relays');
    assert.equal((await shown()).pop(), 'page: Relays');
    await x.evaluate('CoasterUI.closeSheets()');
  });

  await t.test('a click beside it closes it, unless something is typed', async () => {
    await x.press('Add account', '#view');
    await x.press('Create a new account', TOP);
    await outside();
    assert.deepEqual(await shown(), [], 'the card under it is still there');

    await settings('Change PIN');
    await sleep(300);
    // Selecting what is in a field can end beside the card. That is not a click beside it.
    const [ix, iy] = await x.evaluate(`(() => { const r = document.querySelector('${TOP} input').getBoundingClientRect(); return [r.left + 20, r.top + 10]; })()`);
    await mouse('mousePressed', ix, iy);
    await mouse('mouseReleased', 180, 6);
    assert.equal((await shown()).pop(), 'card: Change PIN');
    await x.evaluate(`document.querySelector('${TOP} input').value = '${PIN}'`);
    await outside();
    assert.equal((await shown()).pop(), 'card: Change PIN', 'what was typed is gone');
    await x.evaluate(`document.querySelector('${TOP} input').value = ''`);
    await outside();
    assert.deepEqual(await shown(), ['page: Settings'], 'a page under a card stays');
    await x.evaluate('CoasterUI.closeSheets()');
  });

  await t.test('a tall one scrolls in a small window', async () => {
    await x.size({ width: 320, height: 300 });
    await settings('Change PIN');
    await sleep(300);
    const fits = await x.evaluate(`(() => { const s = document.querySelector('${TOP}'); s.scrollTop = 0; const top = s.querySelector('h1').getBoundingClientRect().top; s.scrollTop = 9999; const r = s.querySelector('.primary').getBoundingClientRect(); return [top >= 0, r.bottom <= innerHeight, s.scrollWidth <= s.clientWidth]; })()`);
    assert.deepEqual(fits, [true, true, true]);
    await x.evaluate('CoasterUI.closeSheets()');
    await x.size();
  });

  await t.test('an approval covers a card, and the account on it opens the others', async () => {
    const one = await x.openPage('https://one.test/');
    await x.front();
    await x.signIn(one);
    await x.gone();
    await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
    await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
    await x.worker(`addAuthorizedAccount('one.test', '${x.bea}')`);
    await x.reload();
    await x.press('Add account', '#view');
    const answer = await x.ask(one, `window.nostr.signEvent({ kind: 1, content: 'hi', created_at: ${Math.floor(Date.now() / 1000)}, tags: [] })`);
    await x.card();
    const hit = await x.evaluate(`(() => { const r = document.querySelector('#approval .host').getBoundingClientRect(); return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).closest('#approval'); })()`);
    assert.equal(hit, true);
    // The panel behind is blurred, so the card itself says it is Coaster.
    assert.equal(await x.evaluate(`(() => { const l = document.querySelector('#approval .lockup'); return l.getBoundingClientRect().height >= 30 && l.nextElementSibling.matches('.host'); })()`), true);
    // In a tall panel it is as tall as what is on it, with the answers right below; in a short one they stay in view.
    const place = () => x.evaluate(`(() => { const box = (q) => document.querySelector('#approval ' + q).getBoundingClientRect(); return { card: box('.card').height, gap: box('.card-foot .buttons').top - box('.about').bottom, answers: box('.card-foot .buttons').bottom }; })()`);
    await x.size({ width: 360, height: 1000 });
    const tall = await place();
    assert.ok(tall.card < 700 && tall.gap < 60, JSON.stringify(tall));
    await x.size({ width: 360, height: 420 });
    assert.ok((await place()).answers <= 420, 'the answers are out of view');
    await x.size();
    await x.evaluate(`document.querySelector('button.account-line').click()`);
    assert.equal(await x.evaluate(`document.querySelector('button.account-line').getAttribute('aria-expanded')`), 'true');
    await x.evaluate(`[...document.querySelectorAll('.signer .option')].find((b) => b.textContent.includes('Bea')).click()`);
    assert.deepEqual(await x.evaluate(`[document.querySelector('.account-line .who-name').textContent, !!document.querySelector('.signer .menu'), document.activeElement.matches('.account-line')]`), ['Bea', false, true]);
    await x.press('Sign');
    assert.equal((await answer()).ok.pubkey, x.bea);
    await x.gone();
  });
  assert.deepEqual(x.errors, []);
});
