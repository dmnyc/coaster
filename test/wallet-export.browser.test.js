'use strict';
// Taking a wallet connection to another app: the PIN first, then the text and a code to scan.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');
const { _internals } = require('./helpers/real-extension.js');
const { pretendWallet } = require('./helpers/wallet.js');
const { scanner } = require('./helpers/scan.js');

test('exporting a wallet connection', { timeout: 60000 }, async (t) => {
  const w = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (e, r) => w.onEvent(e, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  const connection = w.connection(x.relay.url, '0c'.repeat(32)) + '&lud16=me%40pay.test';
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection });
  await x.reload();
  await x.front();
  const scan = await scanner(t, x);
  const TOP = '#sheets .sheet:last-child';
  await x.press('Wallet', '.tabs');
  await x.waitFor(`!!document.querySelector('.wallet-rows .row-link')`);
  await x.evaluate(`document.querySelector('.wallet-rows .row-link').click()`);
  await x.press('Export wallet connection', TOP);
  assert.ok(await x.evaluate(`document.querySelector('#view .disclaimer').textContent.startsWith('IMPORTANT: Coaster never holds user funds.')`));
  const tryPin = async (pin) => { await x.evaluate(`document.querySelector('${TOP} input').value = '${pin}'`); await x.press('Reveal', TOP); };

  await t.test('a wrong PIN shows nothing', async () => {
    assert.equal((await x.message({ type: 'COASTER_REVEAL_WALLET', pubkey: x.me })).ok, false);
    await tryPin('not the pin');
    await x.waitFor(`(document.querySelector('${TOP} .error') || {}).textContent`);
    assert.equal(await x.evaluate(`document.body.innerText.includes('walletconnect')`), false);
  });

  await t.test('the right one shows the same connection, as text and as a code', async () => {
    await tryPin(_internals.PIN);
    await x.waitFor(`!!document.querySelector('${TOP} .secret-text')`);
    const shown = await x.evaluate(`document.querySelector('${TOP} .secret-text').textContent`);
    if (process.env.SHOTS) { await sleep(400); await x.screenshot(process.env.SHOTS + 'text.png', { width: 360, height: 640 }); }
    assert.equal(shown, (await x.ok({ type: 'COASTER_REVEAL_WALLET', pubkey: x.me, pin: _internals.PIN })).connection);
    assert.deepEqual([...new URL(shown).searchParams].sort(), [...new URL(connection).searchParams].sort());
    assert.equal(new URL(shown).href.split('?')[0], new URL(connection).href.split('?')[0]);
    await x.press('Show QR code', TOP);
    await sleep(400);
    assert.equal(await scan('code'), shown);
    await x.press('Hide QR code', TOP);
    assert.equal(await x.evaluate(`[!!document.querySelector('${TOP} canvas'), document.querySelector('${TOP} .secret-text').textContent.length > 0].join()`), 'false,true');
    await x.evaluate(`document.querySelector('${TOP} .card-close').click()`);
    assert.deepEqual(await x.evaluate(`[document.querySelectorAll('.sheet').length, document.querySelectorAll('.secret-text').length]`), [1, 0], 'it goes back to Manage wallet');
  });

  await t.test('disconnecting, from the same page, goes back to a tab with no wallet', async () => {
    await x.press('Disconnect wallet', TOP);
    await x.press('Disconnect', TOP);
    await x.waitFor(`document.querySelector('#view').innerText.includes('Connect a wallet')`);
    assert.equal(await x.evaluate(`document.querySelectorAll('.sheet').length`), 0);
    assert.equal((await x.message({ type: 'COASTER_REVEAL_WALLET', pubkey: x.me, pin: _internals.PIN })).connection || '', '');
  });
  assert.deepEqual(x.errors, []);
});
