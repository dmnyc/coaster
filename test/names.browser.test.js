'use strict';
// Names and pictures come from the profile (kind 0). Without one an account goes by a drink, the
// same drink every time, and wears Coaster's mark.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, startRelay, sleep, SK } = require('./helpers/sites.js');
const { png } = require('./helpers/png.js');
const { _internals } = require('./helpers/real-extension.js');

test('names and pictures', { timeout: 60000 }, async (t) => {
  // A picture that loads, and one that does not.
  const pictures = await startRelay({ tls: _internals.localCert(), http: (q, r) => { const ok = q.url === '/ok.png'; r.writeHead(ok ? 200 : 404, { 'content-type': 'image/png' }); r.end(ok ? png() : ''); } });
  t.after(() => pictures.close());
  let x;
  try { x = await startWithSites({ hosts: `MAP pics.test 127.0.0.1:${pictures.port}` }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.reload();
  await x.front();
  await x.size();
  const drink = (pubkey) => x.evaluate(`cocktailName('${pubkey}')`);
  const named = async (pubkey) => (await x.ok({ type: 'COASTER_GET_STATE' })).accounts.find((a) => a.pubkey === pubkey).name;
  const profile = (at, p) => x.put({ kind: 0, created_at: at, tags: [], content: JSON.stringify(p) }, 'bea');
  const refresh = () => x.evaluate(`CoasterProfiles.refresh('${x.bea}')`);
  const shown = () => x.evaluate(`[...document.querySelectorAll('.item')].map((r) => [r.querySelector('.name').textContent, r.querySelector('.avatar img').getAttribute('src')])`);

  await t.test('a bare key goes by its drink, before it is added and after', async () => {
    const name = await drink(x.bea);
    assert.match(name, /^\S+ \S+$/);
    await x.press('Add account', '#view');
    await x.evaluate(`[...document.querySelectorAll('.sheet .choices button')].find((b) => b.textContent.startsWith('Import a key')).click()`);
    await x.evaluate(`document.querySelector('.sheet:last-child input').value = '${SK.bea}'`);
    await x.press('Continue', '.sheet:last-child');
    await x.waitFor(`/No profile found/.test((document.querySelector('.lookup') || {}).textContent)`, 15000);
    assert.equal(await x.evaluate(`document.querySelector('.person .name').textContent`), name);
    assert.equal(await x.evaluate(`document.querySelector('.person .avatar img').getAttribute('src')`), 'icons/person.svg');
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'import.png', { width: 360, height: 640 });
    await x.press('Add this account', '.sheet:last-child');
    await x.waitFor(`!document.querySelector('.sheet')`);
    assert.equal(await named(x.bea), name);
    assert.deepEqual((await shown())[1], [name, 'icons/person.svg']);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'list.png', { width: 360, height: 640 });
  });

  await t.test('a new account asks for no name', async () => {
    await x.press('Add account', '#view');
    await x.evaluate(`[...document.querySelectorAll('.sheet .choices button')].find((b) => b.textContent.startsWith('Create')).click()`);
    assert.equal(await x.evaluate(`document.querySelectorAll('.sheet:last-child input').length`), 0);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'create.png', { width: 360, height: 640 });
    await x.press('Create', '.sheet:last-child');
    await x.waitFor(`document.querySelectorAll('.item').length === 3`);
    const { accounts } = await x.ok({ type: 'COASTER_GET_STATE' });
    assert.equal(accounts[2].name, await drink(accounts[2].pubkey));
    await x.evaluate('CoasterUI.closeSheets()');
    await x.evaluate(`document.querySelector('.item .item-actions .icon-btn').click()`);
    assert.equal(await x.evaluate(`[...document.querySelectorAll('.sheet button')].some((b) => b.textContent.includes('Rename'))`), false);
    await x.evaluate('CoasterUI.closeSheets()');
  });

  await t.test('the profile names it, and a profile without a name gives the drink back', async () => {
    profile(1700000000, { name: 'Bea', picture: 'https://pics.test/ok.png' });
    await refresh();
    assert.equal(await named(x.bea), 'Bea');
    await x.reload();
    await x.waitFor(`document.querySelectorAll('.item')[1] && (document.querySelectorAll('.item')[1].querySelector('.avatar img') || { src: '' }).src === 'https://pics.test/ok.png'`, 10000);
    profile(1700000001, { about: 'nothing else', picture: 'https://pics.test/gone.png' });
    await refresh();
    assert.equal(await named(x.bea), await drink(x.bea));
    await x.reload();
    await x.waitFor(`document.querySelectorAll('.item')[1] && (document.querySelectorAll('.item')[1].querySelector('.avatar img') || { getAttribute() {} }).getAttribute('src') === 'icons/person.svg'`, 10000);
  });
  await sleep(100);
  assert.deepEqual(x.errors.filter((e) => !/404|Failed to load resource/.test(JSON.stringify(e))), []);
});
