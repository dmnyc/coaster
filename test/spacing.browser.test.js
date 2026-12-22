'use strict';
// Words have room: no text sits against a control, and no paragraph leaves a word or two alone
// on its last line. Measured on every screen at a sidebar's usual width.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep, PIN, SK } = require('./helpers/sites.js');
const { pretendWallet, invoice } = require('./helpers/wallet.js');

const ROOM = 8; // px between text and a control above or below it
const LAST = 0.3; // the last line, as a share of the longest
const LOOK = `(() => {
  const top = document.querySelector('#approval:not([hidden])') || document.querySelector('#sheets .sheet:last-child') || document.querySelector('#app');
  const seen = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const box = (e) => e.getBoundingClientRect();
  const lines = (e) => { // the lines of text in an element, as [top, bottom, left, right]
    const out = []; const r = document.createRange(); r.selectNodeContents(e);
    for (const q of r.getClientRects()) { if (!q.width) continue; const l = out.find((o) => q.top < o[1] - 2 && q.bottom > o[0] + 2); if (l) { l[0] = Math.min(l[0], q.top); l[1] = Math.max(l[1], q.bottom); l[2] = Math.min(l[2], q.left); l[3] = Math.max(l[3], q.right); } else out.push([q.top, q.bottom, q.left, q.right]); }
    return out.sort((a, b) => a[0] - b[0]);
  };
  const controls = [...top.querySelectorAll('button:not(.link):not(.row-link):not(.item-main):not(.icon-btn), input:not([type=checkbox]):not([type=radio]), select, textarea, .choice, .joined, .block pre, .qr, .secret-text')].filter(seen);
  const out = [];
  for (const e of top.querySelectorAll('p, h1, h2, .hint, .note, .label, .block-label, .link, .who-sub, .check > span, .toggle-label, .row-link-label')) {
    if (!seen(e) || !e.textContent.trim() || e.closest('.sr-only, .sheet-head, .tabs')) continue;
    const ls = lines(e);
    if (!ls.length) continue;
    const pane = e.closest('.card-body, .card-foot'); // text scrolled out of its pane is not beside anything
    if (pane && (ls[ls.length - 1][1] > box(pane).bottom || ls[0][0] < box(pane).top)) continue;
    const words = e.textContent.trim().slice(0, 50);
    const t = [ls[0][0], ls[ls.length - 1][1]];
    for (const c of controls) {
      if (c.contains(e) || e.contains(c)) continue;
      const b = box(c);
      if (b.right <= ls[0][2] || b.left >= ls[0][3]) continue;
      const gap = b.top >= t[1] - 2 ? b.top - t[1] : t[0] >= b.bottom - 2 ? t[0] - b.bottom : null;
      if (gap !== null && gap < ${ROOM} - 0.5) out.push('tight ' + gap.toFixed(1) + ': ' + words);
    }
    if (ls.length > 1 && !e.matches('.who-sub')) {
      const w = ls.map((l) => l[3] - l[2]);
      if (w[w.length - 1] < Math.max(...w) * ${LAST}) out.push('alone: ' + words);
    }
  }
  return out;
})()`;

test('text has room', { timeout: 90000 }, async (t) => {
  const w = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (e, r) => w.onEvent(e, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
  const one = await x.openPage('https://one.test/');
  await x.reload();
  await x.front();
  await x.signIn(one);
  await x.gone();
  await x.ok({ type: 'COASTER_SET_LEVEL', host: 'one.test', pubkey: x.me, level: 'trusted' });

  const found = [];
  const look = async (where) => {
    await sleep(250);
    for (const words of await x.evaluate(LOOK)) found.push(where + ' | ' + words);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + where.replace(/[^a-z]+/gi, '-') + '.png', { width: 360, height: 640 });
  };
  const TOP = '#sheets .sheet:last-child';
  const row = async (label, within = TOP) => {
    const find = `[...document.querySelectorAll('${within} .row-link')].find((b) => b.textContent.startsWith(${JSON.stringify(label)}))`;
    await x.waitFor('!!' + find);
    await x.evaluate(find + '.click()');
  };
  const back = () => x.evaluate(`document.querySelector('${TOP} .sheet-head .icon-btn').click()`);
  const home = () => x.evaluate('CoasterUI.closeSheets()');
  await x.size();

  for (const tab of ['Accounts', 'Sites', 'Activity', 'Wallet']) { await x.press(tab, '.tabs'); await look(tab); }
  await x.press('Quick start with Rizful', '#view');
  await look('Rizful');
  await home();

  await x.press('Sites', '.tabs');
  const tap = async (find) => { await x.waitFor('!!' + find); await x.evaluate(find + '.click()'); };
  await tap(`[...document.querySelectorAll('#view .item-main')].find((b) => b.textContent.includes('one.test'))`);
  await x.waitFor(`!!document.querySelector('.site-account')`);
  await look('a site, trusted');
  for (const level of ['Ask each time', 'Block']) {
    await tap(`[...document.querySelectorAll('.site-account .choice label')].find((l) => l.textContent === '${level}')`);
    await look('a site, ' + level);
  }
  await home();

  await x.press('Accounts', '.tabs');
  await x.evaluate(`document.querySelector('.item .item-actions .icon-btn').click()`);
  await look('an account');
  const rows = await x.evaluate(`[...document.querySelectorAll('${TOP} button.row-link')].map((b) => b.querySelector('.row-link-label').textContent)`);
  for (const label of rows) { await row(label); await look('an account, ' + label); await back(); }
  for (const kind of ['nsec', 'ncryptsec']) {
    await row('Back up key');
    await x.evaluate(`[...document.querySelectorAll('${TOP} .choice label')].find((l) => l.textContent === '${kind}').click()`);
    await look('back up, ' + kind);
    await x.evaluate(`document.querySelectorAll('${TOP} form input').forEach((i, n) => { i.value = n === 2 ? '${PIN}' : 'long password'; })`);
    await x.press('Show key', TOP);
    await x.waitFor(`!!document.querySelector('${TOP} .secret-text')`, 20000);
    await look('back up, shown, ' + kind);
    await back();
  }
  await home();
  await x.press('Add account', '#view');
  await look('add account');
  for (const label of await x.evaluate(`[...document.querySelectorAll('${TOP} button.row-link')].map((b) => b.querySelector('.row-link-label').textContent)`)) { await row(label); await look('add account, ' + label); await back(); }
  await home();

  await x.evaluate(`document.querySelector('.top .icon-btn').click()`);
  await look('settings');
  for (const label of ['Change PIN', 'Export a vault', 'Restore a vault', 'Relays', 'Erase everything']) { await row(label); await look('settings, ' + label); await back(); }
  await home();
  await x.evaluate(`document.querySelector('#view > .lockup').click()`);
  await look('about');
  await home();

  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: w.connection(x.relay.url, '0c'.repeat(32)) + '&lud16=me%40pay.test' });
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
  assert.deepEqual(found, []);
  assert.deepEqual(x.errors, []);
});
