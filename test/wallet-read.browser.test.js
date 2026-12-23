'use strict';
// A site reading back your own wallet connection gets the calm card, even on its first request here:
// a page can still be signed in from before, through another signer. Everything else stays red.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');

const WALLET = 'nostr+walletconnect://' + 'ab'.repeat(32) + '?relay=wss%3A%2F%2Frelay.example&secret=' + 'cd'.repeat(32);
const OTHER = 'nostr+walletconnect://' + 'ef'.repeat(32) + '?relay=wss%3A%2F%2Frelay.example&secret=' + '12'.repeat(32);

test('reading your own wallet', { timeout: 90000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.front();
  await x.size();
  // Encrypted to the account itself with its own key, as a wallet backup on a relay is.
  const seal = (text) => x.worker(`(async () => { const k = await KS.getPrivkey(${JSON.stringify(x.me)}); return NostrTools.nip44.encrypt(${JSON.stringify(text)}, NostrTools.nip44.getConversationKey(k, ${JSON.stringify(x.me)})); })()`);
  // Sent by someone else, to this account.
  const theirs = await x.worker(`(async () => { const T = NostrTools, k = T.generateSecretKey(); return [T.getPublicKey(k), T.nip44.encrypt(${JSON.stringify(WALLET)}, T.nip44.getConversationKey(k, ${JSON.stringify(x.me)}))]; })()`);
  const read = (page, text, from = x.me) => x.ask(page, `window.nostr.nip44.decrypt(${JSON.stringify(from)}, ${JSON.stringify(text)})`);
  const says = (words) => x.waitFor(`(() => { const c = document.querySelector('#approval .card'); return c && c.innerText.includes(${JSON.stringify(words)}) && c.innerText; })()`);
  const one = await x.openPage('https://one.test/');

  await t.test('a site’s first request here: calm, once, for every wallet of yours', async () => {
    const answer = await read(one, await seal(WALLET));
    await x.press('Allow once');
    const card = await says('wants to read your wallet connection');
    assert.doesNotMatch(card, /decrypted a|I understand/);
    if (process.env.SHOTS) { await sleep(400); await x.screenshot(process.env.SHOTS + 'wallet-read.png', { width: 360, height: 640 }); }
    await x.press('Allow');
    assert.deepEqual(await answer(), { ok: WALLET });
    const again = await read(one, await seal(OTHER));
    await x.press('Allow once');
    assert.deepEqual(await again(), { ok: OTHER });
  });

  // The site may read this account's wallets by now, and is trusted: a phrase still asks, each one.
  await t.test('a recovery phrase asks in its own words, once for each phrase, wallets allowed or not', async () => {
    const PHRASE = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    const SECOND = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above';
    await x.ok({ type: 'COASTER_SET_LEVEL', host: 'one.test', pubkey: x.me, level: 'trusted' });
    const beside = JSON.stringify({ mnemonic: PHRASE, nwc: WALLET });
    for (const text of [PHRASE, beside, SECOND, JSON.stringify({ a: { b: SECOND.split(' ') } }, null, 4)]) {
      const answer = await read(one, await seal(text));
      const card = await says('wants to read your wallet’s recovery phrase');
      assert.match(card, /can take everything in the wallet/);
      assert.doesNotMatch(card, /legal winner|letter advice|I understand/);
      if (process.env.SHOTS && text === PHRASE) { await sleep(400); await x.screenshot(process.env.SHOTS + 'seed-read.png', { width: 360, height: 640 }); await x.size(); }
      await x.press('Allow');
      assert.deepEqual(await answer(), { ok: text });
      await x.gone();
      const again = await read(one, await seal(text)); // the same one: no card
      assert.deepEqual(await again(), { ok: text });
      assert.equal(await x.evaluate(`document.querySelector('#approval').hidden`), true);
    }
    const wallet = await read(one, await seal(OTHER)); // and the wallets allowed before still are
    assert.deepEqual(await wallet(), { ok: OTHER });
    await x.ok({ type: 'COASTER_SET_LEVEL', host: 'one.test', pubkey: x.me, level: 'ask' });
  });

  await t.test('turning it down keeps it from the page', async () => {
    const two = await x.openPage('https://two.test/');
    const answer = await read(two, await seal(WALLET));
    await x.press('Allow once');
    await says('wants to read your wallet connection');
    await x.press('Reject');
    assert.ok((await answer()).error);
  });

  await t.test('a private key of yours, or a wallet from someone else, is still red', async () => {
    const nsec = await x.worker(`NostrTools.nip19.nsecEncode(NostrTools.generateSecretKey())`);
    for (const [text, from] of [[await seal(nsec), x.me], [theirs[1], theirs[0]]]) {
      const answer = await read(one, text, from);
      await x.press('Allow once');
      await says('This site decrypted a secret');
      await x.press('Reject');
      assert.ok((await answer()).error);
    }
  });
  assert.deepEqual(x.errors, []);
});
