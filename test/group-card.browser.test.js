'use strict';
// A card that answers several requests at once: it says who each message goes to, and the account
// picked on it stays picked when another request joins. And the notice for a browser that shows
// Coaster no websites.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, SK } = require('./helpers/sites.js');

test('a card for several requests', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.reload();
  const one = await x.openPage('https://one.test/');
  await x.front();
  await x.size();
  await x.signIn(one);
  await x.gone();
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
  await x.worker(`addAuthorizedAccount('one.test', '${x.bea}')`);

  await t.test('THE ACCOUNT PICKED STAYS PICKED when another request joins', async () => {
    const ask = (n) => `window.__n${n} = window.nostr.signEvent({ kind: 1, content: 'note ${n}', created_at: Math.floor(Date.now() / 1000), tags: [] })`;
    const first = await x.ask(one, ask(1));
    await x.card();
    await x.evaluate(`document.querySelector('button.account-line').click()`);
    await x.evaluate(`[...document.querySelectorAll('.signer .option')].find((b) => b.textContent.includes('Bea')).click()`);
    await one.evaluate(`${ask(2)}.catch(() => {}); 0`);
    await x.waitFor(`document.querySelectorAll('#approval .about .block').length === 2`);
    assert.equal(await x.evaluate(`document.querySelector('.account-line .who-name').textContent`), 'Bea');
    await x.press('Sign all 2');
    assert.equal((await first()).ok.pubkey, x.bea);
    assert.equal(await one.evaluate(`window.__n2.then((e) => e.pubkey)`), x.bea);
    await x.gone();
  });

  await t.test('ENCRYPTED MESSAGES SAY WHO EACH GOES TO', async () => {
    const seal = (to, text) => `window.nostr.nip44.encrypt('${to}', '${text}')`;
    await one.evaluate(`${seal(x.bea, 'to bea')}.catch(() => {}); ${seal(x.cal, 'to cal')}.catch(() => {}); 0`);
    await x.waitFor(`document.querySelectorAll('#approval .about .block').length === 2`);
    const said = await x.evaluate(`[...document.querySelectorAll('#approval .about .block')].map((b) => b.innerText)`);
    const [bea, cal] = [await x.worker(`self.NostrTools.nip19.npubEncode('${x.bea}').slice(0, 10)`), await x.worker(`self.NostrTools.nip19.npubEncode('${x.cal}').slice(0, 10)`)];
    assert.ok(said[0].includes(bea) && said[0].includes('to bea'), said[0]);
    assert.ok(said[1].includes(cal) && said[1].includes('to cal'), said[1]);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'group.png', { width: 360, height: 640 });
    await x.press('Reject all');
    await x.gone();
  });

  await t.test('no access to websites is said, with the way to grant it', async () => {
    assert.equal(await x.evaluate(`document.body.innerText.includes('see websites yet')`), false);
    // Read again when access changes, as when it is taken away in the browser's settings.
    await x.evaluate(`chrome.permissions.contains = async () => false; chrome.permissions.request = async () => { window.__asked = true; chrome.permissions.contains = async () => true; return true; }; 0`);
    await x.evaluate(`chrome.permissions.onRemoved.dispatch ? chrome.permissions.onRemoved.dispatch({}) : 0`);
    await x.press('Wallet', '.tabs'); await x.press('Accounts', '.tabs');
    await x.waitFor(`document.body.innerText.includes('Coaster can’t see websites yet.')`, 5000);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'access.png', { width: 360, height: 640 });
    await x.press('Grant access', '#notices');
    await x.waitFor(`window.__asked && !document.body.innerText.includes('see websites yet')`);
  });
  await t.test('a notice has room around it, and its X stays on its line', async () => {
    await x.evaluate(`chrome.storage.local.set({ coaster_other_signer: { at: 1 } })`);
    await x.reload();
    const at = await x.waitFor(`(() => { const n = document.querySelector('.notice'); if (!n) return null; const b = n.querySelector('button').getBoundingClientRect(), s = n.querySelector('span').getBoundingClientRect(); return JSON.stringify({ left: s.left, right: innerWidth - b.right, beside: b.left >= s.right }); })()`);
    const p = JSON.parse(at);
    assert.ok(p.left >= 12 && p.right >= 8 && p.beside, at);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'notice.png', { width: 360, height: 300 });
  });
  assert.deepEqual(x.errors, []);
});
