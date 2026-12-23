'use strict';
// The buttons on an approval, as in Sidecar: one under another, the answer first, then trust,
// then the way out, and the 30-minute shortcut as a line below them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');

test('approval buttons', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.reload();
  const one = await x.openPage('https://one.test/');
  await x.front();
  await x.size();
  // Words from top to bottom, and whether each has a line of its own as wide as the first.
  const buttons = () => x.evaluate(`(() => {
    const all = [...document.querySelectorAll('.card-foot > .stack > button')].filter((b) => b.offsetParent).map((b) => [b.textContent, b.getBoundingClientRect()]);
    return { words: all.map(([w]) => w), stacked: all.every(([, r], i) => !i || (r.top >= all[i - 1][1].bottom && r.width === all[0][1].width)) };
  })()`);
  const shot = async (name) => {
    if (!process.env.SHOTS) return;
    for (const mode of ['', 'blackout']) {
      await x.evaluate(`document.documentElement.dataset.mode = '${mode}'`);
      await sleep(300);
      await x.screenshot(process.env.SHOTS + name + (mode && '-' + mode) + '.png', { width: 360, height: 640 });
    }
    await x.evaluate(`delete document.documentElement.dataset.mode`);
  };
  const note = (n) => `window.nostr.signEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: 'Hello ${n}' })`;

  await t.test('signing in: allow, trust, reject', async () => {
    const answer = await x.ask(one, 'window.nostr.getPublicKey()');
    await x.card();
    assert.deepEqual(await buttons(), { words: ['Allow once', 'Trust this site', 'Reject'], stacked: true });
    await shot('buttons-login');
    await x.press('Allow once');
    await answer();
    await x.gone();
  });

  await t.test('signing: sign, reject; then the shortcut; then the offer', async () => {
    const seen = [];
    for (let n = 1; n <= 6; n++) {
      const answer = await x.ask(one, note(n));
      await x.card();
      const b = await buttons();
      assert.equal(b.stacked, true);
      const offer = await x.evaluate(`[...document.querySelectorAll('.offer:not([hidden]) button')].map((e) => e.textContent)`);
      seen.push(offer.length ? 'offer' : b.words.length === 3 ? 'line' : 'plain');
      assert.deepEqual(b.words.slice(0, 2), ['Sign', 'Reject']);
      if (seen.at(-1) === 'line') { assert.equal(b.words[2], 'Keep signing as Tester for 30 minutes'); await shot('buttons-line'); }
      if (offer.length) {
        assert.equal(offer.at(-1), 'Not now');
        assert.ok(await x.evaluate(`document.querySelector('.card .content').getBoundingClientRect().bottom <= document.querySelector('.card-foot').getBoundingClientRect().top`), 'the note is in view on a short panel');
        await shot('buttons-offer');
        await x.press('Not now');
        assert.equal(await x.evaluate(`document.querySelector('.offer').hidden`), true);
        await x.press('Reject');
        await answer();
        await x.gone();
        break;
      }
      await x.press('Sign');
      await answer();
      await x.gone();
    }
    assert.deepEqual([seen[0], seen.includes('line'), seen.at(-1)], ['plain', true, 'offer'], seen.join());
  });
  assert.deepEqual(x.errors, []);
});
