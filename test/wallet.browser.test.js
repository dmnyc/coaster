'use strict';
// Money, in a real Chrome against a pretend wallet: budgets, double payments, two accounts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep, SK } = require('./helpers/sites.js');
const { pretendWallet, invoice } = require('./helpers/wallet.js');

test('paying', { timeout: 60000 }, async (t) => {
  const mine = pretendWallet('0a'.repeat(32));
  const beas = pretendWallet('0b'.repeat(32), { balance: 777 });
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (ev, r) => { mine.onEvent(ev, r); beas.onEvent(ev, r); } } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: mine.connection(x.relay.url, '0c'.repeat(32)) });
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.bea, connection: beas.connection(x.relay.url, '0d'.repeat(32)) });
  const one = await x.openPage('https://one.test/');
  await x.reload();
  await x.front();
  await x.signIn(one);
  await x.gone();
  const pay = (inv) => x.ask(one, `window.webln.enable().then(() => window.webln.sendPayment('${inv}'))`);

  await t.test('each account has its own balance', async () => {
    assert.equal((await x.ok({ type: 'COASTER_WALLET_BALANCE', pubkey: x.me })).sats, 50000);
    assert.equal((await x.ok({ type: 'COASTER_WALLET_BALANCE', pubkey: x.bea })).sats, 777);
  });

  await t.test('a site payment asks, and Reject sends nothing', async () => {
    const answer = await pay(invoice(21, 'coffee'));
    const card = await x.card();
    assert.match(card, /21 sats[\s\S]*coffee/);
    await x.press('Reject');
    assert.ok((await answer()).error);
    assert.equal(mine.paid.length, 0);
  });

  await t.test('approving pays once', async () => {
    await x.gone();
    const answer = await pay(invoice(22));
    await x.card();
    await x.press('Pay 22 sats');
    assert.ok((await answer()).ok);
    assert.equal(mine.paid.length, 1);
  });

  await t.test('a daily allowance cannot be overspent by asking all at once', async () => {
    await x.gone();
    await x.ok({ type: 'COASTER_SET_BUDGET', pubkey: x.me, host: 'one.test', budgetSats: 100 });
    mine.paid.length = 0;
    const list = [1, 2, 3, 4, 5].map(() => invoice(40));
    await one.evaluate(`window.__many = 0; ${JSON.stringify(list)}.forEach((i) => window.webln.sendPayment(i).then(() => {}, () => {}).then(() => __many++)); 0`);
    await x.card();
    await sleep(1000);
    assert.equal(mine.paid.length, 2, 'only two payments of 40 fit in 100');
    // They take turns, so each refusal brings up the next card.
    for (let i = 0; i < 50 && await one.evaluate('window.__many') < 5; i++) { await x.ok({ type: 'COASTER_REJECT_ALL_PENDING' }); await sleep(100); }
    assert.equal(await one.evaluate('window.__many'), 5);
    await x.gone();
    assert.equal(mine.paid.length, 2);
    await x.ok({ type: 'COASTER_SET_BUDGET', pubkey: x.me, host: 'one.test', budgetSats: 0 });
  });

  await t.test('a large payment takes two presses', async () => {
    mine.paid.length = 0;
    const answer = await pay(invoice(5000000));
    await x.card();
    await x.press('Confirm amount above');
    await sleep(300);
    assert.equal(mine.paid.length, 0);
    await x.press('Pay 5,000,000 sats');
    assert.ok((await answer()).ok);
    assert.equal(mine.paid.length, 1);
    await x.gone();
  });

  await t.test('the panel cannot send one invoice twice', async () => {
    mine.paid.length = 0;
    mine.behave = async () => { await sleep(700); return {}; };
    const inv = invoice(30);
    const m = { type: 'COASTER_WALLET_PAY', pubkey: x.me, invoice: inv };
    const [a, b] = await Promise.all([x.message(m), x.message(m)]);
    assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
    assert.equal(mine.paid.length, 1);
  });

  await t.test('two accounts can pay at the same moment', async () => {
    mine.paid.length = 0;
    const send = (pubkey, sats) => x.message({ type: 'COASTER_WALLET_PAY', pubkey, invoice: invoice(sats) });
    const [a, b] = await Promise.all([send(x.me, 31), send(x.bea, 32)]);
    assert.ok(a.ok && b.ok, JSON.stringify([a, b]));
    assert.equal(mine.paid.length, 1);
    assert.equal(beas.paid.length, 1);
  });

  await t.test('a refusal is final, and says so', async () => {
    mine.behave = async () => ({ error: { code: 'INSUFFICIENT_BALANCE', message: 'not enough' } });
    const r = await x.message({ type: 'COASTER_WALLET_PAY', pubkey: x.me, invoice: invoice(33) });
    assert.equal(r.ok, false);
    assert.notEqual(r.errorKey, 'unknown-outcome');
  });

  await t.test('a bad connection is refused and the working one stays', async () => {
    const r = await x.message({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: 'https://example.com' });
    assert.equal(r.errorKey, 'bad-connection');
    assert.equal((await x.ok({ type: 'COASTER_WALLET_BALANCE', pubkey: x.me })).sats, 50000);
  });
  assert.deepEqual(x.errors, []);
});
