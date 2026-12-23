'use strict';
// A copied key stays on the clipboard until something replaces it, so a card offers to clear it.
// And small things on the panel that have to survive a redraw or a Back.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep, PIN } = require('./helpers/sites.js');
const { pretendWallet, invoice } = require('./helpers/wallet.js');

const TOP = '#sheets .sheet:last-child';

test('copying a secret, and forms that must not lose their place', { timeout: 90000 }, async (t) => {
  const w = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (e, r) => w.onEvent(e, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.reload();
  await x.front();
  await x.waitFor(`!!document.querySelector('.item .item-actions .icon-btn')`);
  await x.evaluate(`window.__clip = []; navigator.clipboard.writeText = async (v) => { if (window.__no) throw new Error('no'); __clip.push(v); }; 0`);
  const card = `document.querySelector('.clip-card.shown')`;
  const clip = () => x.evaluate('__clip');
  const reveal = async () => {
    await x.evaluate(`document.querySelector('.item .item-actions .icon-btn').click()`);
    await x.waitFor(`[...document.querySelectorAll('${TOP} button.row-link')].some((b) => /Back up private key/.test(b.textContent))`);
    await x.evaluate(`[...document.querySelectorAll('${TOP} button.row-link')].find((b) => /Back up private key/.test(b.textContent)).click()`);
    await x.waitFor(`!!document.querySelector('${TOP} form input')`);
    await x.evaluate(`document.querySelector('${TOP} form input').value = '${PIN}'`);
    await x.press('Show key', TOP);
    await x.waitFor(`!!document.querySelector('${TOP} .secret-text')`);
  };

  await t.test('the card stays, and clears the clipboard when asked', async () => {
    await reveal();
    await x.press('Copy key', TOP);
    await x.waitFor(`!!${card}`);
    assert.match(await x.evaluate(`${card}.innerText`), /^Private key copied. Clear your clipboard after pasting./);
    assert.match((await clip())[0], /^nsec1/);
    if (process.env.SHOTS) { await sleep(400); await x.screenshot(process.env.SHOTS + 'clip.png', { width: 360, height: 640 }); }
    await sleep(4000); // longer than a toast
    assert.ok(await x.evaluate(`!!${card}`));
    // Copying the secret by hand is still the secret.
    await x.evaluate(`getSelection().selectAllChildren(document.querySelector('${TOP} .secret-text')); document.querySelector('${TOP} .secret-text').dispatchEvent(new ClipboardEvent('copy', { bubbles: true })); 0`);
    assert.ok(await x.evaluate(`!!${card}`));
    // Refused, it stays; allowed, it empties the clipboard and goes.
    await x.evaluate('window.__no = true');
    await x.press('Clear clipboard', '.clip-card');
    await x.waitFor(`document.querySelector('#toasts').innerText.includes('Couldn’t clear the clipboard')`);
    assert.ok(await x.evaluate(`!!${card}`));
    await x.evaluate('window.__no = false');
    await x.press('Clear clipboard', '.clip-card');
    await x.waitFor(`!document.querySelector('.clip-card')`);
    assert.equal((await clip()).at(-1), '');
  });

  await t.test('another copy takes the card away, and an encrypted key has none', async () => {
    await x.press('Copy key', TOP);
    await x.waitFor(`!!${card}`);
    await x.press('Done', TOP);
    await x.waitFor(`document.querySelectorAll('.sheet').length === 1`);
    await x.evaluate(`document.querySelector('${TOP} .npub-row .icon-btn').click()`);
    await x.waitFor(`!document.querySelector('.clip-card')`);
    assert.match((await clip()).at(-1), /^npub1/);
    await x.evaluate(`document.querySelector('${TOP} .card-close').click()`);
  });

  const field = `document.querySelector('#view input[type=password]')`;
  await t.test('a connection being pasted survives a profile arriving, and not a change of tab', async () => {
    await x.press('Wallet', '.tabs');
    await x.waitFor(`!!${field}`);
    await x.evaluate(`${field}.focus(); ${field}.value = 'nostr+walletconnect://half'`);
    // Anything that changed the accounts has the panel draw itself again.
    await x.evaluate(`document.querySelector('#view').dataset.old = '1'`);
    await x.worker(`announce('locked')`);
    await x.waitFor(`document.querySelector('#view') && !document.querySelector('#view').dataset.old && !!${field}`);
    assert.equal(await x.evaluate(`document.activeElement === ${field}`), true);
    assert.equal(await x.evaluate(`${field}.value`), 'nostr+walletconnect://half');
    await x.press('Sites', '.tabs');
    await x.press('Wallet', '.tabs');
    await x.waitFor(`!!${field}`);
    assert.equal(await x.evaluate(`${field}.value`), '');
  });

  await t.test('a payment that ends after Back still says how', async () => {
    await x.evaluate(`${field}.value = ${JSON.stringify(w.connection(x.relay.url, '0c'.repeat(32)))}`);
    await x.press('Connect', '#view');
    await x.waitFor(`!!document.querySelector('.wallet-rows')`, 20000);
    for (const [sats, end, says] of [[21, {}, 'Paid 21 sats'], [22, { error: { code: 'PAYMENT_FAILED', message: 'no route' } }, 'No route']]) {
      let release;
      w.behave = () => new Promise((r) => { release = () => r(end); });
      await x.press('Send', '#view');
      await x.waitFor(`!!document.querySelector('${TOP} input')`);
      await x.evaluate(`document.querySelector('${TOP} input').value = '${invoice(sats)}'; document.querySelector('${TOP} input').dispatchEvent(new Event('input'))`);
      await x.waitFor(`document.querySelector('${TOP} .primary').textContent === 'Pay ${sats} sats'`);
      await x.press('Pay ' + sats + ' sats', TOP);
      for (let i = 0; i < 100 && !release; i++) await sleep(50);
      await x.evaluate(`document.querySelector('${TOP} .card-close').click()`);
      release();
      await x.waitFor(`[...document.querySelectorAll('.toast.shown')].some((e) => e.textContent.includes('${says}'))`, 15000);
    }
  });
  assert.deepEqual(x.errors, []);
});
