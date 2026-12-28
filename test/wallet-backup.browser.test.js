'use strict';
// The wallet connection saved on relays: the record Sidecar keeps, both ways.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep, SK } = require('./helpers/sites.js');
const { pretendWallet } = require('./helpers/wallet.js');

const DTAG = 'sidecar:nwc-backup';

test('wallet backup', { timeout: 90000 }, async (t) => {
  const first = pretendWallet('0a'.repeat(32));
  const second = pretendWallet('0b'.repeat(32), { balance: 777 });
  // As relays do with this kind: the newest record stands and the ones before it go.
  let hoards = false;
  const replace = (ev, events) => { for (let i = events.length - 1; i >= 0; i--) if (events[i].kind === 30078 && events[i].pubkey === ev.pubkey && events[i].created_at < ev.created_at) events.splice(i, 1); };
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (ev, r) => { first.onEvent(ev, r); second.onEvent(ev, r); if (ev.kind === 30078 && !hoards) replace(ev, r.events); } } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  const A = first.connection(x.relay.url, '0c'.repeat(32));
  const B = second.connection(x.relay.url, '0d'.repeat(32));
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.bea });
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.bea, connection: A });
  await x.reload();
  await x.front();

  const TOP = '#sheets .sheet:last-child';
  const says = (text, within = 'body') => x.waitFor(`document.querySelector('${within}').innerText.includes(${JSON.stringify(text)})`, 20000);
  const toast = (text) => x.waitFor(`[...document.querySelectorAll('.toast')].some((e) => e.textContent === ${JSON.stringify(text)})`, 20000);
  const records = () => x.relay.events.filter((e) => e.kind === 30078 && e.pubkey === x.bea && e.tags.some((g) => g[0] === 'd' && g[1] === DTAG)).sort((a, b) => b.created_at - a.created_at);
  const newest = () => records()[0];
  const key = `Uint8Array.from('${SK.bea}'.match(/../g), (h) => parseInt(h, 16))`;
  // What Sidecar does with the same key and nothing of Coaster's in between.
  const open = (content) => x.evaluate(`NostrTools.nip44.decrypt(${JSON.stringify(content)}, NostrTools.nip44.getConversationKey(${key}, '${x.bea}'))`);
  const seal = (text) => x.evaluate(`NostrTools.nip44.encrypt(${JSON.stringify(text)}, NostrTools.nip44.getConversationKey(${key}, '${x.bea}'))`);
  const now = () => Math.floor(Date.now() / 1000);
  const shot = async (name) => { if (process.env.SHOTS) { await sleep(500); await x.screenshot(process.env.SHOTS + name + '.png', { width: 360, height: 640 }); } };
  const openSheet = async () => {
    await x.waitFor(`document.querySelector('.wallet-rows .row-link')`);
    await x.evaluate(`document.querySelector('.wallet-rows .row-link').click()`);
  };
  const balance = async () => (await x.ok({ type: 'COASTER_WALLET_BALANCE', pubkey: x.bea })).sats;

  await t.test('backing up writes the record Sidecar reads', async () => {
    await x.press('Wallet', '.tabs');
    await says('Not backed up', '.wallet-rows');
    await shot('tab');
    await openSheet();
    await says('This wallet is not backed up.', TOP);
    await shot('none');
    await x.press('Back up', TOP);
    await toast('Wallet backed up');
    await says('This wallet is backed up.', TOP);
    assert.equal(await x.evaluate(`document.querySelectorAll('.backup-state .icon').length`), 0, 'the words say it');
    await shot('done');
    const e = newest();
    assert.deepEqual(e.tags, [['d', DTAG], ['encryption', 'nip44']]);
    assert.equal(e.content.includes('walletconnect'), false);
    assert.equal(await open(e.content), A);
    await x.evaluate('CoasterUI.closeSheets()');
    await says('Backed up', '.wallet-rows');
  });

  await t.test('a different wallet on the relays is said, and asked about before it is replaced', async () => {
    // Written by a computer whose clock runs ahead: a new backup must still come out on top.
    x.put({ kind: 30078, created_at: now() + 500, tags: [['d', DTAG], ['encryption', 'nip44']], content: await seal(B) }, 'bea');
    await x.reload();
    await x.press('Wallet', '.tabs');
    await openSheet();
    await says('Your relays hold a different one.', TOP);
    await shot('stale');
    await x.press('Back up', TOP);
    await says('Replace the backup?', TOP);
    await x.press('Cancel', TOP);
    assert.equal(await open(newest().content), B);
    await x.press('Back up', TOP);
    await x.press('Replace backup', TOP);
    await toast('Wallet backed up');
    assert.equal(await open(newest().content), A);
    assert.equal(await x.evaluate(`document.querySelectorAll('.sheet').length`), 1);
  });

  await t.test('deleting leaves nothing to restore, and the wallet connected', async () => {
    const remove = async () => {
      await x.press('Delete backup', TOP);
      await says('The connected wallet stays.', TOP);
      await x.press('Delete backup', TOP + ' form');
    };
    // First a relay that holds on to the old copy: that is said, not hidden.
    hoards = true;
    await remove();
    await toast('1 relay still holds the backup.');
    hoards = false;
    await x.waitFor(`document.querySelectorAll('.sheet').length === 1`);
    await remove();
    await toast('Backup deleted');
    assert.equal(newest().content, '');
    assert.ok(x.relay.events.some((e) => e.kind === 5 && e.tags.some((g) => g[1] === `30078:${x.bea}:${DTAG}`)));
    assert.equal(await balance(), 50000);
    await x.evaluate('CoasterUI.closeSheets()');
  });

  await t.test('with no wallet: nothing to restore is said, then Sidecar’s backup comes back', async () => {
    await x.ok({ type: 'COASTER_WALLET_DISCONNECT', pubkey: x.bea });
    await x.reload();
    await x.press('Wallet', '.tabs');
    await x.press('Restore from Nostr', '#view');
    await says('No wallet backup found on your relays.', '#view');
    await shot('connect');
    x.put({ kind: 30078, created_at: newest().created_at + 1, tags: [['d', DTAG], ['encryption', 'nip44']], content: await seal(B) }, 'bea');
    await x.press('Restore from Nostr', '#view');
    await toast('Wallet restored');
    assert.equal(await balance(), 777);
    await says('Backed up', '.wallet-rows');
  });

  await t.test('the worker opens a wallet backup and nothing else', async () => {
    const secret = await seal('a private message');
    const wallet = await seal(A);
    const refused = async (template, who = 'bea') => {
      const r = await x.message({ type: 'COASTER_WALLET_RESTORE', pubkey: x.bea, events: [x.sign(template, who)] });
      assert.equal(r.ok, false);
      assert.equal(JSON.stringify(r).includes('private message'), false);
    };
    const at = now();
    await refused({ kind: 30078, created_at: at, tags: [['d', DTAG]], content: secret });
    await refused({ kind: 30078, created_at: at, tags: [['d', 'something-else']], content: wallet });
    await refused({ kind: 4, created_at: at, tags: [['d', DTAG]], content: wallet });
    await refused({ kind: 30078, created_at: at, tags: [['d', DTAG]], content: wallet }, 'cal');
    const good = await x.ok({ type: 'COASTER_WALLET_RESTORE', pubkey: x.bea, events: [x.sign({ kind: 30078, created_at: at, tags: [['d', DTAG]], content: wallet }, 'bea')] });
    assert.equal(JSON.stringify(good).includes('0c0c'), false, 'the panel was handed the connection');
    assert.equal(await balance(), 50000);
  });

  await t.test('a relay that cannot be reached is not “no backup”', async () => {
    await x.ok({ type: 'COASTER_SET_RELAYS', relays: { 'ws://127.0.0.1:9': { read: true, write: true } } });
    await x.reload();
    await x.press('Wallet', '.tabs');
    await says('Couldn’t check', '.wallet-rows');
    await openSheet();
    await says('Couldn’t check what your relays hold.', TOP);
    await shot('unknown');
    await x.press('Back up', TOP);
    await x.press('Replace backup', TOP);
    await says('None of your relays accepted it.', TOP);
  });

  await t.test('when no relay at all would open, Restore says so and what to do', async () => {
    await x.ok({ type: 'COASTER_WALLET_DISCONNECT', pubkey: x.bea });
    const restore = async (relays) => {
      await x.ok({ type: 'COASTER_SET_RELAYS', relays: Object.fromEntries(relays.map((u) => [u, { read: true, write: true }])) });
      await x.reload();
      await x.press('Wallet', '.tabs');
      await x.press('Restore from Nostr', '#view');
    };
    await restore(['ws://127.0.0.1:9', 'ws://127.0.0.1:19']);
    await says('None of your relays would open.', '#view');
    await shot('none-open');
    // One dead relay is most likely that relay.
    await restore(['ws://127.0.0.1:9']);
    await says('Could not reach your relays', '#view');
  });
  assert.deepEqual(x.errors, []);
});
