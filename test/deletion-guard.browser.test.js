'use strict';
// What a trusted site may erase without a card: a few things an hour, and never the whole
// account. Counted across requests, so thirty at once are not thirty first ones.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');

const id = (n) => n.toString(16).padStart(64, '0');
const sign = (kind, tags) => `window.nostr.signEvent({ kind: ${kind}, content: '', tags: ${JSON.stringify(tags)}, created_at: Math.floor(Date.now() / 1000) })`;
const del = (from, count) => sign(5, Array.from({ length: count }, (_, i) => ['e', id(from + i)]));

test('deletions and Request to Vanish on a trusted site', { timeout: 90000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  const one = await x.openPage('https://one.test/');
  await x.front();
  await x.signIn(one);
  await x.gone();
  await x.ok({ type: 'COASTER_SET_LEVEL', host: 'one.test', pubkey: x.me, level: 'trusted' });
  const head = async () => (await x.ok({ type: 'COASTER_GET_PENDING' })).head;
  const next = async (not) => { for (let i = 0; i < 160; i++) { const h = await head(); if (h && h.groupIds[0] !== not) return h.groupIds[0]; await sleep(50); } throw new Error('no card'); };
  const answer = (card, action) => x.ok({ type: 'COASTER_PROMPT_RESULT', ids: [card], action, extra: {} });
  const shot = async (name) => { if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + name + '.png', { width: 360, height: 640 }); };

  await t.test('one post goes without a card', async () => {
    assert.ok((await (await x.ask(one, del(1, 1)))()).ok);
    assert.equal(await head(), null);
  });

  await t.test('a request to vanish always gets one, held until it is read', async () => {
    const gone = await x.ask(one, sign(62, [['relay', 'ALL_RELAYS']]));
    const text = await x.card();
    assert.match(text, /This action erases data/);
    assert.match(text, /This can’t be undone/);
    assert.match(text, /All relays/);
    const held = () => x.evaluate(`document.querySelector('#approval .primary').disabled`);
    assert.equal(await held(), true);
    await shot('vanish');
    await x.press('I understand');
    assert.equal(await held(), false);
    await x.press('Reject');
    assert.ok((await gone()).error);
    await x.gone();
  });

  await t.test('more than the limit in one request', async () => {
    const many = await x.ask(one, del(100, 25));
    const text = await x.card();
    assert.match(text, /This site is deleting a lot. If you sign, it can delete 10 more before Coaster asks again/);
    assert.match(text, /Items to delete\s+25/);
    await shot('many');
    await x.press('Sign');
    assert.ok((await many()).ok);
    await x.gone();
  });

  await t.test('thirty at once: a card for each run of them, not thirty and not none', async () => {
    await one.evaluate(`window.__done = []; for (let i = 0; i < 30; i++) window.nostr.signEvent({ kind: 5, content: '', tags: [['e', (1000 + i).toString(16).padStart(64, '0')]], created_at: Math.floor(Date.now() / 1000) }).then(() => __done.push('ok'), () => __done.push('no')); 0`);
    const done = async (n) => { for (let i = 0; i < 160 && (await one.evaluate('__done.length')) < n; i++) await sleep(50); await sleep(300); return one.evaluate('__done'); };
    const first = await next();
    assert.equal((await done(10)).length, 10, 'counted across requests');
    await answer(first, 'once');
    assert.equal((await done(21)).length, 21, 'one yes covers its own and the next ten');
    await answer(await next(first), 'reject');
    const all = await done(30);
    assert.deepEqual([all.filter((r) => r === 'ok').length, all.filter((r) => r === 'no').length], [21, 9], 'one no covers everything waiting');
    await x.gone();
  });

  await t.test('past the limit, other kinds are as before', async () => {
    const after = await x.ask(one, del(5000, 1));
    await answer(await next(), 'reject');
    assert.ok((await after()).error);
    assert.ok((await (await x.ask(one, sign(7, [['e', id(1)]])))()).ok);
  });
  assert.deepEqual(x.errors, []);
});
