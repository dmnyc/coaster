'use strict';
// From screen to screen, in whatever language the panel is in: T() is the panel's own word for one.
const assert = require('node:assert/strict');
const { PIN } = require('./sites.js');
const { invoice } = require('./wallet.js');

// The tabs, a site, an account and its key.
async function first({ x, look, T, TOP, row, rowNamed, back, home, tap }) {
  for (const tab of ['Accounts', 'Sites', 'Activity', 'Wallet']) { await x.press(tab, '.tabs'); await look(tab); }
  await x.press('Quick start with Rizful', '#view');
  await look('Rizful');
  await home();

  await x.press('Sites', '.tabs');
  await tap(`[...document.querySelectorAll('#view .item-main')].find((b) => b.textContent.includes('one.test'))`);
  await x.waitFor(`!!document.querySelector('.site-account')`);
  await look('a site, trusted');
  for (const level of [await T('Ask every time'), await T('Blocked')]) {
    await tap(`[...document.querySelectorAll('.site-account .choice label')].find((l) => l.textContent === '${level}')`);
    await look('a site, ' + level);
  }
  await home();
  // A second account signed in to the same site.
  await x.worker(`addAuthorizedAccount('one.test', '${x.bea}')`);
  await x.ok({ type: 'COASTER_MOVE_SITE', host: 'one.test', pubkey: x.bea });
  await x.ok({ type: 'COASTER_SET_LEVEL', host: 'one.test', pubkey: x.me, level: 'trusted' });
  await x.press('Accounts', '.tabs');
  await x.press('Sites', '.tabs');
  await tap(`[...document.querySelectorAll('#view .item-main')].find((b) => b.textContent.includes('one.test'))`);
  await x.waitFor(`document.querySelectorAll('.site-account').length === 2`);
  await look('a site, two accounts');
  await x.waitFor(`document.querySelector('${TOP}').innerText.includes(${JSON.stringify(await T('More than one account is signed in here, so Coaster asks each time.'))})`);
  await tap(`[...document.querySelectorAll('${TOP} .menu .option')].find((b) => b.textContent.includes('Tester'))`);
  await x.waitFor(`document.querySelector('${TOP}').innerText.includes(${JSON.stringify(await T('On {{host}}, switch to {{name}} or sign in with it. Some sites only need a reload.', { host: 'one.test', name: 'Tester' }))})`);
  await look('a site, moved');
  await x.evaluate(`document.querySelector('${TOP} .sheet-body').scrollTop = 9999`);
  await look('a site, two accounts, the end');
  await home();
  await x.ok({ type: 'COASTER_MOVE_SITE', host: 'one.test', pubkey: x.me });

  await x.press('Accounts', '.tabs');
  await x.evaluate(`document.querySelector('.item .item-actions .icon-btn').click()`);
  await look('an account');
  const rows = await x.evaluate(`[...document.querySelectorAll('${TOP} button.row-link')].map((b) => b.querySelector('.row-link-label').textContent)`);
  for (const label of rows) { await rowNamed(label); await look('an account, ' + label); await back(); }
  await row('Back up private key');
  await look('back up');
  await x.evaluate(`document.querySelector('${TOP} form input').value = '${PIN}'`);
  await x.press('Show key', TOP);
  for (const kind of ['nsec', 'ncryptsec']) {
    await x.waitFor(`!!document.querySelector('${TOP} .choice')`, 20000);
    await x.evaluate(`[...document.querySelectorAll('${TOP} .choice label')].find((l) => l.textContent === '${kind}').click()`);
    if (kind === 'ncryptsec') {
      await look('back up, ncryptsec');
      await x.evaluate(`document.querySelectorAll('${TOP} form input').forEach((i) => { i.value = 'long password'; })`);
      await x.press('Encrypt & show', TOP);
    }
    await x.waitFor(`!!document.querySelector('${TOP} .secret-text')`, 20000);
    await look('back up, shown, ' + kind);
    await x.press('Show QR code', TOP);
    await look('back up, code, ' + kind);
  }
  await home();
}

// Adding, settings, the wallet, approvals and the lock.
async function second({ x, w, one, look, T, TOP, row, back, home }) {
  // Trust is offered only while one account is signed in.
  await x.ok({ type: 'COASTER_SET_LEVEL', host: 'one.test', pubkey: x.me, level: 'ask' });
  await x.ask(one, `window.nostr.nip04.decrypt('${x.bea}', 'abc?iv=def')`);
  await x.waitFor(`[...document.querySelectorAll('#approval .stack button')].some((b) => b.textContent === ${JSON.stringify(await T('Trust this site'))})`);
  await look('approval, trust');
  await x.press('Reject');
  await x.gone();
  await x.worker(`addAuthorizedAccount('one.test', '${x.bea}')`); // so approvals say there are two
  await x.press('Add account', '#view');
  await look('add account');
  for (const label of ['Import a key', 'Create a new account', 'Restore a vault']) { await row(label); await look('add account, ' + label); await back(); }
  await home();

  await x.evaluate(`document.querySelector('.top .icon-btn:has(.icon-sliders)').click()`);
  await look('settings');
  for (const label of ['Change PIN', 'Export a vault', 'Restore a vault', 'Relays', 'Erase everything']) { await row(label); await look('settings, ' + label); await back(); }
  await row('Export a vault');
  await x.evaluate(`document.querySelector('${TOP} form input').value = '${PIN}'`);
  await x.press('Continue', TOP);
  await x.waitFor(`document.querySelectorAll('${TOP} form input').length === 2`);
  await look('settings, Export a vault, password');
  await back();
  await home();
  await x.evaluate(`document.querySelector('#view > .lockup').click()`);
  await look('about');
  await home();

  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: w.connection(x.relay.url, '0c'.repeat(32)) + '&lud16=me%40pay.test' });
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', generate: true });
  await x.reload();
  await x.size();
  w.history = [{ type: 'outgoing', amount: 21000, fees_paid: 1000, settled_at: 1, payment_hash: 'ab'.repeat(32), description: 'Thank you for the long post about sourdough, the photos and the starter.' }];
  await x.waitFor(`!!document.querySelector('.wallet-line strong') && !!document.querySelector('.remind')`);
  await look('Accounts, with a wallet and a reminder');
  await x.press('Wallet', '.tabs');
  await x.waitFor(`!!document.querySelector('.tx')`);
  await look('wallet');
  await x.evaluate(`document.querySelector('.tx .item-main').click()`);
  await look('wallet, an open payment');
  for (const label of ['Send', 'Receive']) { await x.press(label, '#view'); await look('wallet, ' + label); await home(); }
  await row('Manage wallet', '#view');
  await x.waitFor(`!!document.querySelector('.backup-state svg')`, 20000);
  await look('manage wallet');
  for (const label of ['Export wallet connection', 'Disconnect wallet']) { await row(label); await look('manage wallet, ' + label); await back(); }
  await home();

  const now = Math.floor(Date.now() / 1000);
  await x.ok({ type: 'COASTER_SET_LEVEL', host: 'one.test', pubkey: x.me, level: 'ask' });
  for (const [name, ask] of [
    ['a note', `window.nostr.signEvent({ kind: 1, created_at: ${now}, tags: [], content: 'Hello' })`],
    ['a long note', `window.nostr.signEvent({ kind: 1, created_at: ${now}, tags: [], content: 'A long line of words. '.repeat(40) })`],
    ['a warning', `window.nostr.signEvent({ kind: 1, created_at: ${now}, tags: [], content: '<script>alert(1)</script>' })`],
    ['a message', `window.nostr.nip04.decrypt('${x.bea}', 'abc?iv=def')`],
    ['a payment', `window.webln.enable().then(() => window.webln.sendPayment('${invoice(21)}'))`],
  ]) {
    await x.ask(one, ask);
    await x.card();
    await look('approval, ' + name);
    await x.press('Reject');
    await x.gone();
  }
  await x.ok({ type: 'COASTER_LOCK' });
  await x.waitFor(`!!document.querySelector('.unlock')`);
  await look('locked');
}
module.exports = { first, second };
