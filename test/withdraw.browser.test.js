'use strict';
// Withdraw links (LNURL-withdraw): from Receive, or pasted into Send. The service is a fetch the
// worker answers itself, so the whole path from the link to the paid invoice is the real one.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');
const { pretendWallet } = require('./helpers/wallet.js');

test('withdrawing', { timeout: 60000 }, async (t) => {
  const w = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (e, r) => w.onEvent(e, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  const service = (offer, answer = { status: 'OK' }) => x.worker(`(() => { self.asked = self.asked || []; self.fetch = async (u) => { self.asked.push(String(u)); const cb = String(u).includes('/callback'); return new Response(JSON.stringify(cb ? ${JSON.stringify(answer)} : ${JSON.stringify({ tag: 'withdrawRequest', callback: 'https://faucet.test/callback', k1: 'k-1', defaultDescription: 'A drink on the house', minWithdrawable: 10000, maxWithdrawable: 2100000, ...offer })})); }; })(); 0`);
  const asked = () => x.worker(`self.asked || []`);
  const type = (words) => x.evaluate(`(() => { const i = [...document.querySelectorAll('.sheet input')].find((e) => e.type === 'text' && e.offsetParent); i.value = ${JSON.stringify(words)}; i.dispatchEvent(new Event('input')); })()`);
  const go = () => x.evaluate(`[...document.querySelectorAll('.sheet button.primary')].find((b) => b.offsetParent).click()`);
  const button = (words) => x.waitFor(`[...document.querySelectorAll('.sheet button.primary')].some((b) => b.offsetParent && b.textContent === ${JSON.stringify(words)})`);
  const problem = (words) => x.waitFor(`[...document.querySelectorAll('.sheet .error')].some((e) => e.offsetParent && e.textContent === ${JSON.stringify(words)})`);
  const tabs = () => x.evaluate(`[...document.querySelectorAll('.sheet .choice label')].map((l) => l.textContent)`);
  const shot = async (name) => { if (process.env.SHOTS) { await sleep(400); await x.screenshot(process.env.SHOTS + name + '.png', { width: 360, height: 640 }); } };
  const open = async (what, tab) => {
    await x.evaluate('CoasterUI.closeSheets()');
    await x.press('Accounts', '.tabs');
    await x.press('Wallet', '.tabs');
    await x.press(what, '#view');
    if (tab) await x.evaluate(`[...document.querySelectorAll('.sheet .choice label')].find((l) => l.textContent === ${JSON.stringify(tab)}).click()`);
  };
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, force: true, connection: w.connection(x.relay.url, '0c'.repeat(32)) + '&lud16=me%40pay.test' });
  await x.reload();
  await x.front();
  await x.size();

  await t.test('the three tabs fit on one line', async () => {
    await open('Receive', 'Withdraw');
    assert.deepEqual(await tabs(), ['Invoice', 'Address', 'Withdraw']);
    assert.equal(await x.evaluate(`new Set([...document.querySelectorAll('.sheet .choice label')].map((l) => l.getBoundingClientRect().top)).size`), 1);
    await shot('link');
    const over = await x.evaluate(`(async () => {
      const spans = [...document.querySelectorAll('.sheet .choice span')]; const were = spans.map((s) => s.textContent); const out = [];
      for (const { code } of SidecarI18n.languages()) {
        const words = await fetch('locales/' + code + '.json').then((r) => r.json()).catch(() => ({}));
        ['Invoice', 'Address', 'Withdraw'].forEach((k, i) => { spans[i].textContent = words[k] || k; });
        if (new Set(spans.map((s) => s.getBoundingClientRect().top)).size > 1) out.push(code);
      }
      spans.forEach((s, i) => { s.textContent = were[i]; });
      return out;
    })()`);
    assert.deepEqual(over, [], 'they wrap');
  });

  await t.test('what is not a link, or leads to a private address, goes nowhere', async () => {
    await service({});
    for (const [link, words] of [['hello', 'That doesn’t read as a withdraw link.'], ['lnurlw://192.168.1.1/w', 'That link points at a private address, so Coaster won’t open it.']]) {
      await type(link);
      await go();
      await problem(words);
    }
    assert.deepEqual(await asked(), []);
  });

  await t.test('it shows who pays and how much, then waits for the payment', async () => {
    w.settled = false;
    await type('lnurlw://faucet.test/w');
    await go();
    await button('Withdraw 2,100 sats');
    const said = await x.evaluate(`document.querySelector('.sheet .box').innerText`);
    assert.ok(said.includes('faucet.test') && said.includes('A drink on the house') && said.includes('10 to 2,100 sats'), said);
    await shot('offer');
    await x.evaluate(`(() => { const i = document.querySelector('.sheet input[inputmode=numeric]'); i.value = 5; i.dispatchEvent(new Event('input')); })()`);
    await go();
    await problem('10 to 2,100 sats');
    assert.equal((await asked()).length, 1, 'an amount outside the range reached the service');
    await x.evaluate(`(() => { const i = document.querySelector('.sheet input[inputmode=numeric]'); i.value = 21; i.dispatchEvent(new Event('input')); })()`);
    await button('Withdraw 21 sats');
    await go();
    await x.waitFor(`document.querySelector('.sheet .box').innerText.includes('Waiting for faucet.test to pay…')`);
    await shot('waiting');
    const cb = new URL((await asked())[1]);
    assert.equal(cb.searchParams.get('k1'), 'k-1');
    assert.match(cb.searchParams.get('pr'), /^lnbc210n1/);
    w.settled = true;
    await x.waitFor(`!!document.querySelector('.sheet .received')`, 8000);
    assert.ok((await x.evaluate(`document.querySelector('.sheet .received').textContent`)).includes('Received 21 sats'));
    await shot('received');
  });

  await t.test('after a refusal, no second invoice while the first may have been paid', async () => {
    w.settled = false;
    await x.worker('self.asked = []; 0');
    await service({ minWithdrawable: 50000, maxWithdrawable: 50000 }, { status: 'ERROR', reason: 'Out of <b>gin</b>' });
    // Pasted into Send, it opens in Receive by itself.
    await open('Send');
    await type('lnurlw://faucet.test/w');
    await go();
    await button('Withdraw 50 sats');
    assert.equal(await x.evaluate(`document.querySelectorAll('.sheet').length`), 1);
    assert.equal(await x.evaluate(`document.querySelectorAll('.sheet input[inputmode=numeric]').length`), 0, 'one amount, so nothing to type');
    await go();
    await problem('faucet.test said: Out of <b>gin</b>');
    await shot('refused');
    w.settled = true;
    await go();
    await x.waitFor(`!!document.querySelector('.sheet .received')`);
    assert.equal((await asked()).length, 2, 'a second invoice went out for one that was paid');
  });

  await t.test('a wallet that makes no invoices is not offered it', async () => {
    w.methods = ['get_balance', 'pay_invoice'];
    await x.reload();
    await open('Receive');
    await x.waitFor(`document.querySelectorAll('.sheet .choice label').length === 2`);
    assert.deepEqual(await tabs(), ['Invoice', 'Address']);
  });

  if (process.env.SHOTS) {
    w.methods = null;
    for (const [name, settings] of [['de', { language: 'de' }], ['ru', { language: 'ru' }], ['ar', { language: 'ar' }], ['blackout', { language: 'en', appearance: 'blackout' }]]) {
      await x.ok({ type: 'COASTER_SET_SETTINGS', settings });
      await x.reload();
      await x.waitFor(`!!document.querySelector('.tabs [data-tab="wallet"]')`);
      await x.evaluate(`document.querySelector('.tabs [data-tab="wallet"]').click()`);
      await x.waitFor(`document.querySelectorAll('#view .moves button').length === 2`);
      await x.evaluate(`document.querySelectorAll('#view .moves button')[1].click()`);
      await x.evaluate(`document.querySelectorAll('.sheet .choice label')[2].click()`);
      await shot(name);
    }
  }
  assert.deepEqual(x.errors, []);
});
