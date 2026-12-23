'use strict';
// Dragging or Select All takes what is worth copying, and leaves the interface alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');
const { pretendWallet, invoice } = require('./helpers/wallet.js');

test('what can be selected', { timeout: 60000 }, async (t) => {
  const wallet = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (ev, r) => wallet.onEvent(ev, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: wallet.connection(x.relay.url, '0c'.repeat(32)) });
  await x.reload();
  const one = await x.openPage('https://one.test/');
  await x.front();
  const all = () => x.evaluate(`(() => { document.activeElement.blur(); document.execCommand('selectAll'); const s = getSelection().toString().trim(); getSelection().removeAllRanges(); return s; })()`);

  for (const tab of ['Accounts', 'Sites', 'Activity', 'Wallet']) {
    await x.press(tab, '.tabs');
    await sleep(400);
    assert.equal(await all(), '', tab);
  }
  await x.press('Receive', '#view');
  await sleep(400);
  assert.equal(await x.evaluate(`getComputedStyle(document.querySelector('.sheet input')).userSelect`), 'text');
  await x.evaluate('CoasterUI.closeSheets()');

  await x.signIn(one);
  await x.gone();
  await x.ask(one, `window.nostr.signEvent({ kind: 1, content: 'Words worth copying', created_at: ${Math.floor(Date.now() / 1000)}, tags: [] })`);
  await x.card();
  const said = await all();
  assert.match(said, /one\.test/);
  assert.match(said, /Words worth copying/);
  assert.doesNotMatch(said, /Reject|Signing as|Show event/);
  await x.press('Reject');
  await x.gone();

  await x.ask(one, `window.webln.enable().then(() => window.webln.sendPayment('${invoice(21, 'coffee')}'))`);
  await x.card();
  assert.match(await all(), /coffee/);
  await x.press('Reject');
  await x.gone();
});
