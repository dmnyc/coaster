'use strict';
// Connecting a wallet whose relay cannot be reached: the relay is named, not the wallet, and the
// connection can still be saved. Takes the full 30 seconds a request is given.
const test = require('node:test');
const { startWithSites, SK } = require('./helpers/sites.js');

test('a wallet relay that cannot be reached', { timeout: 90000 }, async (t) => {
  let x;
  try { x = await startWithSites({}); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.bea });
  await x.reload();
  await x.press('Wallet', '.tabs');
  await x.waitFor(`!!document.querySelector('#view input, #view textarea')`);
  await x.evaluate(`document.querySelector('#view input, #view textarea').value = 'nostr+walletconnect://${'ab'.repeat(32)}?relay=ws%3A%2F%2F127.0.0.1%3A9&secret=${'0c'.repeat(32)}'`);
  await x.press('Connect', '#view');
  await x.waitFor(`document.querySelector('#view').innerText.includes('Could not reach the wallet’s relay.')`, 45000);
  await x.press('Save it anyway', '#view');
  await x.waitFor(`!document.querySelector('#view').innerText.includes('Connect a wallet')`);
});
