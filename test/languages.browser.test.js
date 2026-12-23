'use strict';
// The panel in other languages: chosen in Settings, remembered, and with room for longer words.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites } = require('./helpers/sites.js');
const { spacing } = require('./helpers/spacing.js');
const { first, second } = require('./helpers/walks.js');

test('choosing a language', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  const one = await x.openPage('https://one.test/');
  await x.reload();
  await x.front();
  await x.size();
  const choose = async (code) => {
    await x.evaluate(`document.querySelector('.top .icon-btn:has(.icon-sliders)').click()`);
    await x.evaluate(`(() => { const s = [...document.querySelectorAll('.sheet select')].find((e) => e.querySelector('[value="ar"]')); s.value = '${code}'; s.dispatchEvent(new Event('change')); })()`);
    await x.waitFor(`window.SidecarI18n && SidecarI18n.lang === '${code}' && !document.querySelector('.sheet') && !!document.querySelector('.tabs button')`);
  };
  const tabs = () => x.evaluate(`[...document.querySelectorAll('.tabs button')].map((b) => b.textContent)`);
  await choose('ar');
  assert.equal(await x.evaluate('document.documentElement.dir'), 'rtl');
  assert.equal((await tabs())[0], 'الحسابات');
  await choose('de');
  assert.deepEqual([await x.evaluate('document.documentElement.dir'), await x.evaluate('document.documentElement.lang')], ['ltr', 'de']);
  assert.equal((await tabs())[0], 'Konten');
  await x.reload();
  assert.equal((await tabs())[0], 'Konten');
  // The approval is in German; what the site hears stays English, since apps match on it.
  const answer = await x.ask(one, 'window.nostr.getPublicKey()');
  assert.match(await x.card(), /möchte deinen öffentlichen Schlüssel/);
  await x.press('Ablehnen');
  assert.match((await answer()).error, /^[\x20-\x7e]+$/);
  assert.deepEqual(x.errors, []);
});

// One written right to left, one with long words.
test('Arabic has room', { timeout: 90000 }, (t) => spacing(t, first, { lang: 'ar' }));
test('Russian has room', { timeout: 90000 }, (t) => spacing(t, second, { lang: 'ru' }));
