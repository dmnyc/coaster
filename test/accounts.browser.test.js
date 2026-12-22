'use strict';
// Two accounts, two sites, in a real Chrome: which account signs, and what switching does.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, SK } = require('./helpers/sites.js');

const note = (text) => `window.nostr.signEvent({ kind: 1, created_at: ${Math.floor(Date.now() / 1000)}, tags: [], content: ${JSON.stringify(text)} })`;

test('sites keep the account they signed in with', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.reload();
  const [one, two] = [await x.openPage('https://one.test/'), await x.openPage('https://two.test/')];
  await x.front();

  await t.test('each site signs in as the account that was active then', async () => {
    assert.equal(await x.signIn(one), x.me);
    await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.bea });
    assert.equal(await x.signIn(two), x.bea);
  });

  const sign = async (page, text) => {
    const answer = await x.ask(page, note(text));
    const card = await x.card();
    await x.press('Sign');
    await x.gone();
    return { card, answer: await answer() };
  };

  await t.test('switching accounts does not move a site', async () => {
    const r = await sign(one, 'still me');
    assert.equal(r.answer.ok.pubkey, x.me);
    assert.match(r.card, /Tester/);
    assert.equal((await sign(two, 'bea here')).answer.ok.pubkey, x.bea);
  });

  await t.test('moving a site in the panel changes who signs, and trust stays with its account', async () => {
    await x.ok({ type: 'COASTER_SET_LEVEL', pubkey: x.me, host: 'one.test', level: 'trusted' });
    await x.ok({ type: 'COASTER_MOVE_SITE', pubkey: x.bea, host: 'one.test' });
    assert.equal((await sign(one, 'moved')).answer.ok.pubkey, x.bea);
  });

  await t.test('blocking an account on a site refuses without a card', async () => {
    await x.ok({ type: 'COASTER_SET_LEVEL', pubkey: x.bea, host: 'two.test', level: 'blocked' });
    const r = await (await x.ask(two, note('no')))();
    assert.ok(r.error);
    assert.equal(await x.evaluate(`document.querySelector('#approval').hidden`), true);
  });

  await t.test('switching the active account ends signing without asking', async () => {
    await x.ok({ type: 'COASTER_SET_LEVEL', pubkey: x.bea, host: 'one.test', level: 'ask' });
    await x.worker(`SidecarRelax.grant('one.test', '${x.bea}', 1800000)`);
    assert.equal((await x.ok({ type: 'COASTER_GET_RELAX' })).length, 1);
    await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
    assert.equal((await x.ok({ type: 'COASTER_GET_RELAX' })).length, 0);
  });

  await t.test('the site line shows a picture only when the site signs as someone else', async () => {
    const line = async (active, name) => {
      await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: active });
      await x.reload();
      await x.evaluate(`CoasterUI.currentHost = async () => 'one.test'; [...document.querySelectorAll('.tabs button')].find((b) => b.textContent === 'Accounts').click()`);
      await x.waitFor(`/Signs as/.test((document.querySelector('.here:not(.remind)') || {}).textContent)`);
      if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'here-' + name + '.png', { width: 360, height: 480 });
      return x.evaluate(`(() => { const e = document.querySelector('.here:not(.remind)'); return [!!e.querySelector('.avatar'), !!e.querySelector('.here-icon'), e.textContent]; })()`);
    };
    assert.deepEqual(await line(x.bea, 'same'), [false, true, 'one.testSigns as Bea']);
    assert.deepEqual(await line(x.me, 'other'), [true, false, 'one.testSigns as Bea']);
  });

  await t.test('removing an account needs the PIN and leaves nothing of it behind', async () => {
    assert.equal((await x.message({ type: 'COASTER_REMOVE_ACCOUNT', pubkey: x.bea, pin: 'wrong' })).ok, false);
    await x.ok({ type: 'COASTER_REMOVE_ACCOUNT', pubkey: x.bea, pin: 'testpin1234' });
    const left = await x.evaluate(`chrome.storage.local.get(null).then((s) => JSON.stringify(s))`);
    assert.equal(left.includes(x.bea), false, 'the removed account is still named in storage');
  });

  await t.test('a page cannot reach keys, settings or approvals', async () => {
    // Asked from the extension's own script inside the page, the closest a page can get.
    for (const type of ['COASTER_GET_STATE', 'COASTER_REVEAL_KEY', 'COASTER_PROMPT_RESULT', 'COASTER_WALLET_PAY', 'COASTER_EXPORT_ALL']) {
      const r = await x.evaluate(`chrome.tabs.query({ url: 'https://one.test/*' }).then(([tab]) => chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [${JSON.stringify(type)}], func: (type) => chrome.runtime.sendMessage({ type, pin: 'testpin1234' }) })).then(([r]) => r.result)`);
      assert.deepEqual(r, { ok: false, error: 'Not allowed from this context' }, type);
    }
  });
  assert.deepEqual(x.errors, []);
});
