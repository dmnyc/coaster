'use strict';
// The payment approval card in a real Chrome: who is paid, and which button is the main one.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');
const { pretendWallet, invoice, signProfile, pubOf } = require('./helpers/wallet.js');

const ALICE = '0e'.repeat(32);
const NOBODY = '0f'.repeat(32);

test('payment card', { timeout: 90000 }, async (t) => {
  const wallet = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (ev, r) => wallet.onEvent(ev, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  x.relay.events.push(signProfile(ALICE, { name: 'Alice' }));
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: wallet.connection(x.relay.url, '0c'.repeat(32)) });
  const one = await x.openPage('https://one.test/');
  await x.reload();
  await x.front();
  await x.size();
  await x.signIn(one);
  await x.gone();
  const pay = (inv) => x.ask(one, `window.webln.enable().then(() => window.webln.sendPayment('${inv}'))`);
  const zap = async (to, sats) => {
    const signed = await x.ask(one, `window.nostr.signEvent({ kind: 9734, created_at: Math.floor(Date.now() / 1000), content: '', tags: [['p', '${pubOf(to)}'], ['amount', '${sats * 1000}'], ['relays', 'wss://relay.test']] })`);
    await x.press('Sign');
    assert.ok((await signed()).ok);
    await x.gone();
  };
  const shot = async (name) => { if (process.env.SHOTS) { await sleep(800); await x.screenshot(process.env.SHOTS + name + '.png'); } };
  const party = (name) => x.waitFor(`(() => { const e = document.querySelector('.card .party'); return e && e.innerText.includes(${JSON.stringify(name)}) && e.innerText; })()`);

  await t.test('a zap names who it is for', async () => {
    await zap(ALICE, 21);
    const answer = await pay(invoice(21, '', { hash: true }));
    const text = await party('Alice');
    assert.match(text, /^To/);
    assert.match(text, /npub1/); // a name alone can be anyone's
    assert.doesNotMatch(await x.card(), /doesn’t say who it pays/);
    await shot('to');
    await x.press('Reject');
    await answer();
    await x.gone();
  });

  await t.test('an invoice that commits to nobody is shown as the zap’s, not as proof', async () => {
    await zap(ALICE, 22);
    const answer = await pay(invoice(22, 'ZEUS Pay'));
    assert.match(await party('Alice'), /^Zap for/);
    assert.match(await x.card(), /The invoice doesn’t say who it pays/);
    await shot('for');
    await x.size();
    assert.ok(await x.evaluate(`document.querySelector('.card .party').getBoundingClientRect().bottom <= document.querySelector('.card-foot').getBoundingClientRect().top`), 'who it is for is in view on a short panel');
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'short.png', { width: 360, height: 640 });
    await x.press('Reject');
    await answer();
    await x.gone();
  });

  await t.test('someone with no name is their npub', async () => {
    await zap(NOBODY, 23);
    const answer = await pay(invoice(23, '', { hash: true }));
    assert.match(await party('npub1'), /^To\s+npub1/);
    await x.press('Reject');
    await answer();
    await x.gone();
  });

  await t.test('no zap, no name', async () => {
    const answer = await pay(invoice(24, 'coffee'));
    await x.card();
    assert.equal(await x.evaluate(`!!document.querySelector('.card .party')`), false);
    await x.press('Reject');
    await answer();
    await x.gone();
  });

  await t.test('invoices can be turned off from the card', async () => {
    const answer = await pay(invoice(6000, 'too much'));
    await x.card();
    await x.press('Disable invoices on this site.');
    assert.match((await answer()).error, /disabled for this site/);
  });

  await t.test('Pay has a row to itself, and the allowance works', async () => {
    // Another site, as a zap signed here for another amount would make the next payment ask.
    const two = await x.openPage('https://two.test/');
    await x.front();
    await x.signIn(two);
    await x.gone();
    const payTwo = (inv) => x.ask(two, `window.webln.enable().then(() => window.webln.sendPayment('${inv}'))`);
    await payTwo(invoice(25, 'coffee'));
    await x.card();
    const box = (words) => x.evaluate(`(() => { const r = [...document.querySelectorAll('.card-foot button')].find((b) => b.textContent.trim() === ${JSON.stringify(words)}).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, width: r.width }; })()`);
    const [go, no, off] = [await box('Pay 25 sats'), await box('Reject'), await box('Disable invoices on this site.')];
    assert.ok(no.top >= go.bottom && off.top >= no.bottom, 'one under another');
    assert.ok(go.width > 280, 'as wide as the card');
    const field = `document.querySelector('.allowance input[inputmode=numeric]')`;
    assert.equal(await x.evaluate(`${field}.disabled`), true);
    await x.evaluate(`document.querySelector('.allowance input[type=checkbox]').click()`);
    assert.equal(await x.evaluate(`!${field}.disabled && document.activeElement === ${field}`), true);
    await shot('allow');
    await x.press('Pay 25 sats');
    await x.gone();
    const next = await payTwo(invoice(26, 'more')); // covered: no card
    assert.ok((await next()).ok);
    assert.equal(wallet.paid.length, 2);
  });

  assert.deepEqual(x.errors, []);
});
