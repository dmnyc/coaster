'use strict';
// The payments in the Wallet tab: who a zap is from, what a row opens to, and staying current.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep, SK } = require('./helpers/sites.js');
const { pretendWallet, zapRequest, signProfile, pubOf } = require('./helpers/wallet.js');

const ALICE = '0e'.repeat(32);
const NOBODY = '0f'.repeat(32);
const APP = '0c'.repeat(32);
const LONG = 'Thank you for the long post about sourdough, the photos and the starter. It is still alive.';

test('the payments', { timeout: 60000 }, async (t) => {
  const mine = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (e, r) => mine.onEvent(e, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  const now = Math.floor(Date.now() / 1000);
  const tx = (o) => ({ type: 'incoming', amount: 21000, settled_at: now - 300, ...o });
  const hash = (n) => n.repeat(32);
  const forged = JSON.stringify({ ...JSON.parse(zapRequest(NOBODY, { content: 'send me money' })), pubkey: pubOf(ALICE) });
  mine.history = [
    tx({ description: zapRequest(ALICE, { content: 'Great post <b>🍊</b>', to: x.me }), payment_hash: hash('a1') }),
    tx({ description: '', metadata: { nostr: JSON.parse(zapRequest(NOBODY, { to: x.me })) }, payment_hash: hash('a2') }),
    tx({ description: forged, payment_hash: hash('a3') }),
    tx({ description: zapRequest(ALICE, { tags: [['anon', '']] }), payment_hash: hash('a4') }),
    tx({ type: 'outgoing', description: zapRequest(ALICE, { to: x.bea }), fees_paid: 1500, payment_hash: hash('a5') }),
    tx({ type: 'outgoing', description: LONG, fees_paid: 0, payment_hash: hash('a6') }),
    tx({ description: '[["text/plain","For lunch"],["text/identifier","a@b.test"]]', payment_hash: hash('a7') }),
    tx({ description: zapRequest(ALICE).slice(0, 180), payment_hash: hash('a8') }),
    tx({ description: null, payment_hash: 'not a hash' }),
  ];
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
  x.relay.events.push(signProfile(ALICE, { name: 'Alice', picture: 'https://pics.test/a.png' }));
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: mine.connection(x.relay.url, APP) });
  await x.reload();
  await x.front();
  await x.size();
  await x.press('Wallet', '.tabs');
  await x.waitFor(`document.querySelectorAll('.tx').length === 9`);
  const titles = () => x.evaluate(`[...document.querySelectorAll('.tx .who-name')].map((e) => e.textContent)`);
  const row = (n) => `document.querySelectorAll('.tx')[${n}]`;
  const click = (n) => x.evaluate(`${row(n)}.querySelector('.item-main').click()`);
  const shot = async (n) => { if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + n + '.png', { width: 360, height: 640 }); };
  const toasts = () => x.evaluate(`document.querySelector('#toasts').innerText`);

  await t.test('rows are named for people, and only on a signature that holds', async () => {
    await x.waitFor(`document.querySelector('.tx .who-name').textContent === 'Zap from Alice'`);
    const list = await titles();
    assert.match(list[1], /^Zap from npub1.+…/);
    assert.equal(list[2], 'Zap', 'a forged request was given a name');
    assert.equal(list[3], 'Zap', 'an anonymous zap was given a name');
    assert.equal(list[4], 'Zap to Bea');
    assert.deepEqual(list.slice(5), [LONG, 'For lunch', 'Received', 'Received']);
    assert.equal(await x.evaluate(`document.querySelectorAll('.tx img, .tx b').length`), 0);
  });

  await t.test('a row opens to the rest, and closes', async () => {
    await click(0);
    const text = await x.evaluate(`${row(0)}.innerText`);
    assert.match(text, /Message\s+Great post <b>🍊<\/b>/);
    assert.match(text, /Date\s+\w+ \d+, \d{4}/);
    assert.match(text, /Payment hash\s+a1a1a1a1a1…a1a1a1/);
    assert.doesNotMatch(text, /Fee/);
    await x.evaluate(`navigator.clipboard.writeText = async (v) => { window.__copied = v; }; ${row(0)}.querySelector('.tx-details button').click()`);
    assert.equal(await x.evaluate('window.__copied'), hash('a1'));
    await x.evaluate(`document.querySelector('#view').scrollTop = 200`);
    await shot('open');
    await click(4);
    assert.match(await x.evaluate(`${row(4)}.innerText`), /Fee\s+1\.5 sats/);
    await click(5);
    assert.ok((await x.evaluate(`${row(5)}.querySelector('.tx-message').textContent`)) === LONG, 'the words cut off in the title are not below it');
    await x.evaluate(`${row(5)}.scrollIntoView()`);
    await shot('open-long');
    await click(6);
    assert.doesNotMatch(await x.evaluate(`${row(6)}.innerText`), /Message/); // it is all in the title already
    for (const n of [4, 5, 6]) await click(n);
    assert.equal(await x.evaluate(`document.querySelectorAll('.tx-details').length`), 1);
  });

  await t.test('hiding the balance hides every amount', async () => {
    await click(4);
    await x.evaluate(`document.querySelector('#view .balance .icon-btn').click()`);
    assert.doesNotMatch(await x.evaluate(`document.querySelector('#view').innerText.replace(/a\\d…?/g, '')`), /21|1\.5|50,000/);
    await x.evaluate(`document.querySelector('#view .balance .icon-btn').click()`);
    await click(4);
  });

  await t.test('a payment the wallet reports shows by itself, with open rows and focus left alone', async () => {
    await x.evaluate(`${row(0)}.querySelector('.item-main').focus()`);
    mine.balance = 50100;
    const added = tx({ amount: 100000, settled_at: now, description: 'New', payment_hash: hash('b1') });
    mine.history = [added, ...mine.history];
    await mine.notify(x.relay, APP, 'payment_received', added);
    await x.waitFor(`document.querySelectorAll('.tx').length === 10 && document.querySelector('.balance strong').textContent === '50,100'`);
    assert.match(await toasts(), /Received 100 sats/);
    assert.equal(await x.evaluate(`${row(1)}.contains(document.activeElement) && !!${row(1)}.querySelector('.tx-details')`), true);
    // Said twice, and an old one a relay kept: neither is news.
    await x.evaluate(`document.querySelector('#toasts').replaceChildren()`);
    await mine.notify(x.relay, APP, 'payment_received', added);
    await mine.notify(x.relay, APP, 'payment_received', { ...added, payment_hash: hash('b2'), settled_at: now - 9000 });
    await sleep(500);
    assert.equal(await toasts(), '');
  });

  // The clock moved on, and the panel coming back into view.
  const later = (minutes) => x.evaluate(`(() => { const real = window.__now = window.__now || Date.now; Date.now = () => real() + ${minutes} * 60000; document.dispatchEvent(new Event('visibilitychange')); })()`);
  await t.test('times stay true, and the wallet is asked again', async () => {
    const before = await x.evaluate(`${row(1)}.querySelector('.when').textContent`);
    mine.balance = 60000;
    mine.asked = mine.listed = 0;
    await later(120);
    assert.notEqual(await x.evaluate(`${row(1)}.querySelector('.when').textContent`), before);
    await x.waitFor(`document.querySelector('.balance strong').textContent === '60,000'`);
    // Nothing new: one question, and the list is left alone.
    await sleep(300);
    mine.asked = mine.listed = 0;
    await later(240);
    await sleep(500);
    assert.deepEqual([mine.asked, mine.listed], [1, 0]);
  });

  await t.test('a wallet that wakes a phone is left alone until asked', async () => {
    await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: mine.connection(x.relay.url, APP) + '&lud16=me@blitzwalletapp.com' });
    await x.reload();
    await x.press('Wallet', '.tabs');
    await x.waitFor(`document.querySelectorAll('.tx').length === 10`);
    mine.asked = 0;
    await later(300);
    await sleep(500);
    assert.equal(mine.asked, 0);
  });

  await t.test('the invoice on screen turns to Received at once, without a toast as well, and the panel goes back by itself', async () => {
    await x.press('Receive', '#view');
    await x.evaluate(`document.querySelector('.sheet input[type=number]').value = 5`);
    await x.press('Create invoice', '.sheet');
    await x.waitFor(`/Waiting for payment/.test(document.querySelector('.sheet').innerText)`);
    mine.settled = true;
    await mine.notify(x.relay, APP, 'payment_received', { amount: 5000, payment_hash: hash('c1'), settled_at: Math.floor(Date.now() / 1000) });
    await x.waitFor(`/Received 5 sats/.test(document.querySelector('.sheet').innerText)`, 2000);
    assert.deepEqual(await x.evaluate(`[document.querySelectorAll('.glow i').length, document.activeElement.textContent, !!document.querySelector('.sheet .qr')]`), [16, 'Done', false]);
    for (const n of [1, 2, 3]) { await sleep(700); await shot('glow-' + n); }
    assert.equal(await toasts(), '');
    await x.waitFor(`!document.querySelector('.sheet')`, 6000);
    assert.equal(await x.evaluate(`document.querySelector('.tabs [aria-current]').textContent`), 'Wallet');
    if (process.env.SHOTS) {
      await x.evaluate(`document.documentElement.dataset.mode = 'blackout'`);
      await x.press('Receive', '#view');
      await x.evaluate(`document.querySelector('.sheet input[type=number]').value = 5`);
      await x.press('Create invoice', '.sheet');
      await x.waitFor(`!!document.querySelector('.glow')`);
      await sleep(1400);
      await shot('glow-black');
    }
  });
  assert.deepEqual(x.errors, []);
});
