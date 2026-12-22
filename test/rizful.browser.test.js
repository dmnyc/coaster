'use strict';
// The Rizful quick start against a stand-in for rizful.com: a one-time code becomes a wallet, and
// nothing it answers is stored unless it is a connection that works.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, startRelay, sleep, SK } = require('./helpers/sites.js');
const { _internals } = require('./helpers/real-extension.js');
const { pretendWallet } = require('./helpers/wallet.js');

test('Rizful quick start', { timeout: 90000 }, async (t) => {
  const asked = [];
  let answer = { status: 400, body: '<h1>expired</h1>' };
  const rizful = await startRelay({
    tls: _internals.localCert(),
    http: (q, r) => {
      let body = '';
      q.on('data', (d) => { body += d; });
      q.on('end', () => {
        if (q.method === 'POST') asked.push({ url: q.url, headers: q.headers, body: JSON.parse(body) });
        r.writeHead(answer.status || 200, { 'content-type': 'application/json' });
        r.end(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body));
      });
    },
  });
  t.after(() => rizful.close());
  const w = pretendWallet('0a'.repeat(32), { balance: 1234 });
  let awake = false;
  let x;
  try {
    x = await startWithSites({
      relayOptions: { onEvent: (ev, r) => { if (awake) w.onEvent(ev, r); } },
      hosts: `MAP rizful.com 127.0.0.1:${rizful.port}, MAP megalithic.me 127.0.0.1:${rizful.port}`,
    });
  } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.bea });
  await x.reload();
  await x.front();

  const TOP = '#sheets .sheet:last-child';
  const says = (text, within = TOP, ms = 40000) => x.waitFor(`document.querySelector('${within}')?.innerText.includes(${JSON.stringify(text)})`, ms);
  const enter = (code) => x.evaluate(`document.querySelector('${TOP} input').value = ${JSON.stringify(code)}`);
  const has = async () => (await x.ok({ type: 'COASTER_WALLET_META', pubkey: x.bea })).has;
  const shot = async (name) => { if (process.env.SHOTS) { await sleep(500); await x.screenshot(process.env.SHOTS + name + '.png', { width: 360, height: 640 }); } };
  const connection = w.connection(x.relay.url, '0c'.repeat(32));

  await x.press('Wallet', '.tabs');
  await says('such as Alby Hub, Zeus, Rizful or Blitz', '#view');
  await x.waitFor(`[...document.querySelectorAll('#view button')].some((b) => b.textContent === 'Quick start with Rizful')`);
  await x.evaluate(`[...document.querySelectorAll('#view button')].find((b) => b.textContent === 'Quick start with Rizful').scrollIntoView({ block: 'center' })`);
  await shot('connect');
  await x.press('Quick start with Rizful', '#view');
  await shot('rizful');

  await t.test('the two buttons open Rizful’s own pages', async () => {
    const opened = async (path) => { for (let i = 0; i < 50; i++) { const p = (await x.targets()).find((g) => g.url === 'https://rizful.com' + path); if (p) return true; await sleep(100); } return false; };
    await x.press('Create a Rizful account', TOP);
    assert.ok(await opened('/create-account'));
    await x.press('Get your one-time code', TOP);
    assert.ok(await opened('/nostr_onboarding_auth_token/get_token'));
    await x.front();
  });

  await t.test('no code asks for one, and sends nothing', async () => {
    await x.press('Connect wallet', TOP);
    await says('Paste the code from Rizful.');
    assert.equal(asked.length, 0);
  });

  await t.test('a refused code, a fault and a strange answer each say so, and store nothing', async () => {
    const wallet = connection.split('?')[0];
    for (const [a, words] of [
      [{ status: 400, body: '<h1>expired</h1>' }, 'Rizful did not accept that code.'],
      [{ status: 502, body: 'bad gateway' }, 'Rizful did not answer.'],
      [{ body: 'not json' }, 'Rizful did not return a wallet connection.'],
      [{ body: { nwc_uri: 'https://evil.example/' } }, 'Rizful did not return a wallet connection.'],
      [{ body: { nwc_uri: 'nostr+walletconnect://abc?relay=wss%3A%2F%2Fr.test&secret=1' } }, 'That is not a wallet connection.'],
      [{ body: { nwc_uri: wallet + '?relay=wss%3A%2F%2Fnwc.primal.net&secret=' + '0c'.repeat(32) } }, 'Primal’s own apps'],
    ]) {
      answer = a;
      await enter('CODE-' + words.length + JSON.stringify(a).length);
      await x.press('Connect wallet', TOP);
      await says(words);
      assert.equal(await has(), false);
    }
    await shot('refused');
  });

  await t.test('a code is spent once: a wallet slow to answer is tried again without a new one', async () => {
    const before = asked.length;
    answer = { body: { nwc_uri: connection, lightning_address: 'bea@rizful.com' } };
    await enter('  CODE-1  ');
    await x.press('Connect wallet', TOP);
    await says('The wallet did not answer.');
    assert.equal(await has(), false);
    assert.equal(asked.length, before + 1);
    const sent = asked[before];
    assert.equal(sent.url, '/nostr_onboarding_auth_token/post_for_secrets');
    assert.deepEqual(sent.body, { secret_code: 'CODE-1', nostr_public_key: x.bea });
    assert.equal(sent.headers.cookie, undefined);

    awake = true;
    answer = { status: 400, body: 'used' };
    await x.press('Connect wallet', TOP);
    await says('1,234', '#view');
    assert.equal(asked.length, before + 1);
    assert.equal(await x.evaluate(`document.querySelectorAll('.sheet').length`), 0);
    assert.equal((await x.ok({ type: 'COASTER_WALLET_META', pubkey: x.bea })).lud16, 'bea@rizful.com');
    await shot('connected');
  });

  await t.test('a pasted Primal connection is refused by name, not left waiting', async () => {
    const r = await x.message({ type: 'COASTER_WALLET_CONNECT', pubkey: x.bea, connection: connection + '&lud16=a%40primal.net', force: true });
    assert.equal(r.ok, false);
    assert.equal(r.errorKey, 'primal');
    // One primal.net relay among others is another wallet's.
    assert.ok((await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.bea, connection: connection + '&relay=wss%3A%2F%2Frelay.primal.net' })).has);
  });
  assert.deepEqual(x.errors, []);
});
