'use strict';
// Adding, settings, the wallet, approvals and the lock. See helpers/spacing.js.
const test = require('node:test');
const { invoice } = require('./helpers/wallet.js');
const { spacing } = require('./helpers/spacing.js');

test('text has room: settings, wallet and approvals', { timeout: 90000 }, (t) => spacing(t, async ({ x, w, one, look, TOP, row, back, home }) => {
  // Trust is offered only while one account is signed in.
  await x.ok({ type: 'COASTER_SET_LEVEL', host: 'one.test', pubkey: x.me, level: 'ask' });
  await x.ask(one, `window.nostr.nip04.decrypt('${x.bea}', 'abc?iv=def')`);
  await x.waitFor(`[...document.querySelectorAll('#approval .stack button')].some((b) => b.textContent === 'Trust this site')`);
  await look('approval, trust');
  await x.press('Reject');
  await x.gone();
  await x.worker(`addAuthorizedAccount('one.test', '${x.bea}')`); // so approvals say there are two
  await x.press('Add account', '#view');
  await look('add account');
  for (const label of ['Import a key', 'Create a new account', 'Restore a vault']) { await row(label); await look('add account, ' + label); await back(); }
  await home();

  await x.evaluate(`document.querySelector('.top .icon-btn').click()`);
  await look('settings');
  for (const label of ['Change PIN', 'Export a vault', 'Restore a vault', 'Relays', 'Erase everything']) { await row(label); await look('settings, ' + label); await back(); }
  await home();
  await x.evaluate(`document.querySelector('#view > .lockup').click()`);
  await look('about');
  await home();

  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: w.connection(x.relay.url, '0c'.repeat(32)) + '&lud16=me%40pay.test' });
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', generate: true });
  await x.reload();
  await x.size();
  await x.waitFor(`!!document.querySelector('.wallet-line strong') && !!document.querySelector('.remind')`);
  await look('Accounts, with a wallet and a reminder');
  await x.press('Wallet', '.tabs');
  await x.waitFor(`!!document.querySelector('.wallet-rows')`);
  await look('wallet');
  for (const label of ['Send', 'Receive', 'Disconnect wallet']) { await x.press(label, '#view'); await look('wallet, ' + label); await home(); }
  await row('Wallet backup', '#view');
  await x.waitFor(`!!document.querySelector('.backup-state svg')`, 20000);
  await look('wallet backup');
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
}));
