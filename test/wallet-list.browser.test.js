'use strict';
// The payments in the Wallet tab: who a zap is from, what a row opens to, and staying current.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, startRelay, sleep, SK } = require('./helpers/sites.js');
const { png } = require('./helpers/png.js');
const { _internals } = require('./helpers/real-extension.js');
const { pretendWallet, zapRequest, signProfile, pubOf, invoice } = require('./helpers/wallet.js');

const ALICE = '0e'.repeat(32);
const NOBODY = '0f'.repeat(32);
const APP = '0c'.repeat(32);
const NOTE = 'c1'.repeat(32);
const INVOICE = invoice(21);
const LONG = 'Thank you for the long post about sourdough, the photos and the starter. It is still alive.';

test('the payments', { timeout: 60000 }, async (t) => {
  const mine = pretendWallet('0a'.repeat(32));
  const asked = [];
  const pictures = await startRelay({ tls: _internals.localCert(), http: (q, r) => { asked.push(q.url); r.writeHead(200, { 'content-type': 'image/png' }); r.end(png()); } });
  t.after(() => pictures.close());
  let x;
  try { x = await startWithSites({ hosts: `MAP pics.test 127.0.0.1:${pictures.port}`, relayOptions: { onEvent: (e, r) => mine.onEvent(e, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  const now = Math.floor(Date.now() / 1000);
  const tx = (o) => ({ type: 'incoming', amount: 21000, settled_at: now - 300, ...o });
  const hash = (n) => n.repeat(32);
  const forged = JSON.stringify({ ...JSON.parse(zapRequest(NOBODY, { content: 'send me money', tags: [['e', NOTE]] })), pubkey: pubOf(ALICE) });
  mine.history = [
    tx({ description: zapRequest(ALICE, { content: 'Great post <b>🍊</b>', to: x.me, tags: [['e', NOTE, 'wss://notes.test']] }), payment_hash: hash('a1'), preimage: hash('b1'), invoice: INVOICE }),
    tx({ description: '', metadata: { nostr: JSON.parse(zapRequest(NOBODY, { to: x.me })) }, payment_hash: hash('a2') }),
    tx({ description: forged, payment_hash: hash('a3'), settled_at: null, created_at: now, preimage: hash('b3'), invoice: 'javascript:alert(1)' }),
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
  x.relay.events.push(signProfile(NOBODY, { picture: 'https://192.168.1.1/a.png' })); // no name, and a picture that is not theirs to ask for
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
    assert.equal(await x.evaluate(`document.querySelectorAll('.tx .who img, .tx b').length`), 0);
  });

  await t.test('a zap that came with a message is marked, however long the name', async () => {
    assert.deepEqual(await x.evaluate(`[...document.querySelectorAll('.tx')].map((e) => { const m = e.querySelector('.message-mark'); return m ? m.title : ''; })`),
      ['Great post <b>🍊</b>', '', 'send me money', '', '', '', '', '', '']);
    await x.evaluate(`document.querySelector('#view').scrollTop = 0`);
    await shot('marks');
    const right = await x.evaluate(`(() => { const b = ${row(0)}.querySelector('bdi'), was = b.textContent; b.textContent = 'A very long name indeed '.repeat(4); const m = ${row(0)}.querySelector('.message-mark').getBoundingClientRect(), n = ${row(0)}.querySelector('.tx-amount').getBoundingClientRect(); b.textContent = was; return [m.width, m.right <= n.left]; })()`);
    assert.deepEqual(right, [13, true]);
  });

  await t.test('a zap wears the picture of who sent it, with the arrow as a badge, unless that is turned off', async () => {
    const faces = () => x.evaluate(`[...document.querySelectorAll('.tx')].map((e) => (e.querySelector('.way img') ? 'face' : '') + (e.querySelector('.way .icon-down, .way .icon-up') ? '+arrow' : ''))`);
    await x.waitFor(`!!document.querySelector('.tx .way.face img')`);
    assert.deepEqual(await faces(), ['face+arrow', ...Array(8).fill('+arrow')]); // not the forged one or the anonymous one
    assert.equal(await x.evaluate(`CoasterProfiles.pictureFor('${pubOf(NOBODY)}')`), '');
    // A picture of any shape fills the circle from its middle, in a row and in an account's own picture.
    for (const [w, tall] of [[20, 60], [60, 20]]) {
      const got = await x.evaluate(`(async () => {
        const c = document.createElement('canvas'); c.width = ${w}; c.height = ${tall}; const g = c.getContext('2d'); g.fillStyle = '#7c5cff'; g.fillRect(0, 0, ${w}, ${tall}); g.fillStyle = '#fff'; g.beginPath(); g.arc(${w} / 2, ${tall} / 2, 9, 0, 7); g.fill();
        const out = [];
        for (const box of [document.querySelector('.tx .way.face'), document.querySelector('.top .avatar')]) {
          const was = box.querySelector('img'), img = new Image(); img.src = c.toDataURL(); await img.decode(); was.replaceWith(img);
          const b = box.getBoundingClientRect(), i = img.getBoundingClientRect();
          out.push([i.left - b.left, i.top - b.top, i.width - b.width, i.height - b.height].map(Math.round).join());
          window.__undo = [...(window.__undo || []), () => img.replaceWith(was)];
        }
        return out; })()`);
      await shot('faces-' + w);
      await x.evaluate(`__undo.forEach((f) => f()); __undo = []; 0`);
      assert.deepEqual(got, ['0,0,0,0', '0,0,0,0'], w + ' by ' + tall);
    }
    await shot('faces');
    await x.evaluate(`document.documentElement.dataset.mode = 'blackout'`);
    await shot('faces-blackout');
    await x.evaluate(`delete document.documentElement.dataset.mode`);
    const flip = async () => {
      await x.evaluate(`document.querySelector('[aria-label="Settings"]').click()`);
      await x.waitFor(`!!document.querySelector('.sheet .rows')`);
      await x.evaluate(`[...document.querySelectorAll('.sheet label')].find((l) => /Profile pictures on zaps/.test(l.textContent)).querySelector('input').click()`);
      await shot('faces-setting');
      await x.evaluate('CoasterUI.closeSheets()');
    };
    await flip();
    await x.waitFor(`document.querySelectorAll('.tx').length === 9 && !document.querySelector('.tx .way img')`);
    const before = asked.length;
    await x.reload(); await x.press('Wallet', '.tabs');
    await x.waitFor(`document.querySelectorAll('.tx').length === 9 && document.querySelector('.tx .who-name').textContent === 'Zap from Alice'`);
    await sleep(500);
    assert.equal(await x.evaluate(`document.querySelectorAll('.tx .way img').length`), 0);
    assert.equal(asked.length, before, 'a picture was asked for with pictures off');
    await flip();
    await x.waitFor(`!!document.querySelector('.tx .way.face img')`);
  });

  await t.test('a row opens to the rest, and closes', async () => {
    await click(0);
    const text = await x.evaluate(`${row(0)}.innerText`);
    assert.match(text, /Message\s+Great post <b>🍊<\/b>/);
    assert.match(text, /Date\s+\w+ \d+, \d{4}/);
    assert.match(text, /Payment hash\s+a1a1a1a1a1a1…a1a1a1a1/);
    assert.doesNotMatch(text, /Fee/);
    const copies = async (n) => {
      await x.evaluate(`navigator.clipboard.writeText = async (v) => { window.__copied.push(v); }; window.__copied = []; ${row(n)}.querySelectorAll('.tx-details button').forEach((b) => b.click())`);
      return x.evaluate(`[[...${row(n)}.querySelectorAll('.tx-details button')].map((b) => b.title), window.__copied]`);
    };
    const [npub, note] = await x.evaluate(`[NostrTools.nip19.npubEncode('${pubOf(ALICE)}'), NostrTools.nip19.neventEncode({ id: '${NOTE}', relays: ['wss://notes.test'] })]`);
    assert.deepEqual(await copies(0), [['Copy note ID', 'Copy npub', 'Copy payment hash', 'Copy preimage', 'Copy invoice'], [note, npub, hash('a1'), hash('b1'), INVOICE]]);
    assert.match(text, /Message[^]+Zapped note\s+nevent1[^]+Date[^]+From\s+npub1[^]+Payment hash/);
    // Forged, not settled, and with something else for an invoice: only the hash is left.
    await click(2);
    assert.deepEqual(await copies(2), [['Copy payment hash'], [hash('a3')]]);
    await click(2);
    await x.evaluate(`document.querySelector('#view').scrollTop = 200`);
    await x.waitFor(`!${row(0)}.querySelector('.item-main > .icon').getAnimations().length`); // turning, the arrow measures wider
    // The details take the row's whole width: labels under its picture, copy buttons under its arrow, each value on one line.
    const edges = await x.evaluate(`(() => { const li = ${row(0)}, at = (e) => e.getBoundingClientRect(), arrow = at(li.querySelector('.item-main > .icon')).right;
      return { left: at(li.querySelector('.row-key')).left - at(li.querySelector('.way')).left, right: [...li.querySelectorAll('.tx-details button .icon')].map((e) => Math.round(at(e).right - arrow)), tall: [...li.querySelectorAll('.tx-details .mono, .tx-details .row-key')].map((e) => Math.round(at(e).height)).filter((n) => n > 22) }; })()`);
    await shot('open');
    assert.deepEqual(edges, { left: 0, right: [0, 0, 0, 0, 0], tall: [] });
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

  await t.test('the balance stays in view, small, when the page scrolls, and moves nothing', async () => {
    const at = () => x.evaluate(`(() => { const p = document.querySelector('.pinned-balance'), v = document.querySelector('#view').getBoundingClientRect(), r = p.getBoundingClientRect(); return { shown: getComputedStyle(p).visibility === 'visible', words: p.textContent, top: Math.round(r.top - v.top), wide: Math.round(r.width - document.querySelector('#view').clientWidth), all: document.querySelector('#view').scrollHeight }; })()`);
    const to = async (y) => { await x.evaluate(`document.querySelector('#view').scrollTop = ${y}`); await sleep(500); return at(); };
    const top = await to(0);
    assert.equal(top.shown, false);
    const down = await to(300);
    await shot('pinned');
    await x.evaluate(`document.documentElement.dataset.mode = 'blackout'`);
    await shot('pinned-blackout');
    await x.evaluate(`delete document.documentElement.dataset.mode`);
    assert.deepEqual({ ...down, words: down.words.replace(/\d+,\d+/, 'N') }, { shown: true, words: 'N sats', top: 8, wide: -32, all: top.all });
    // Its own eye, Send and Receive, which do not take the page back up.
    const bar = (n) => `document.querySelectorAll('.pinned-balance button')[${n}]`;
    await x.evaluate(`${bar(0)}.click()`);
    assert.deepEqual([(await at()).words, await x.evaluate(`document.querySelector('.balance strong').textContent`)], ['••• sats', '•••']);
    await x.evaluate(`${bar(0)}.click()`);
    for (const [n, name] of [[1, 'Send'], [2, 'Receive']]) {
      assert.equal(await x.evaluate(`${bar(n)}.title`), name);
      await x.evaluate(`${bar(n)}.click()`);
      await x.waitFor(`!!document.querySelector('.sheet')`, 5000);
      await x.evaluate(`document.querySelector('.sheet .sheet-head .icon-btn, .sheet .card-close').click()`);
      await x.waitFor(`!document.querySelector('.sheet')`, 5000);
    }
    assert.ok(await x.evaluate(`document.querySelector('#view').scrollTop`) > 200);
    await x.evaluate(`document.querySelector('.pinned-balance').click()`);
    await x.waitFor(`document.querySelector('#view').scrollTop === 0 && getComputedStyle(document.querySelector('.pinned-balance')).visibility === 'hidden'`, 5000);
    await to(300);
    await x.evaluate(`document.querySelector('.balance .icon-btn').click()`);
    assert.equal((await at()).words, '••• sats');
    await x.evaluate(`document.querySelector('.balance .icon-btn').click()`);
    assert.equal((await to(0)).shown, false);
  });

  await t.test('hiding the balance hides every amount', async () => {
    await click(4);
    await x.evaluate(`document.querySelector('#view .balance .icon-btn').click()`);
    assert.doesNotMatch(await x.evaluate(`document.querySelector('#view').innerText.replace(/a\\d…?|\\w+ \\d+, \\d{4}.*/g, '')`), /21|1\.5|50,000/);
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
    await x.evaluate(`document.querySelector('.sheet input[inputmode=numeric]').value = 5`);
    await x.press('Create invoice', '.sheet');
    await x.waitFor(`/Waiting for payment/.test(document.querySelector('.sheet').innerText)`);
    mine.settled = true;
    await mine.notify(x.relay, APP, 'payment_received', { amount: 5000, payment_hash: hash('c1'), settled_at: Math.floor(Date.now() / 1000) });
    await x.waitFor(`/Received 5 sats/.test(document.querySelector('.sheet').innerText)`, 2000);
    assert.deepEqual(await x.evaluate(`[document.querySelectorAll('.glow i').length, document.activeElement.textContent, !!document.querySelector('.sheet .qr-view')]`), [16, 'Done', false]);
    for (const n of [1, 2, 3]) { await sleep(700); await shot('glow-' + n); }
    assert.equal(await toasts(), '');
    await x.waitFor(`!document.querySelector('.sheet')`, 6000);
    assert.equal(await x.evaluate(`document.querySelector('.tabs [aria-current]').textContent`), 'Wallet');
  });
  assert.deepEqual(x.errors, []);
});
