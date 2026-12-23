'use strict';
// What must still ask, and what must stop working when it is taken away, in a real Chrome.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');
const { pretendWallet, invoice } = require('./helpers/wallet.js');

test('guards', { timeout: 90000 }, async (t) => {
  const wallet = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (ev, r) => wallet.onEvent(ev, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: wallet.connection(x.relay.url, '0c'.repeat(32)) });
  await x.reload();
  const one = await x.openPage('https://one.test/');
  await x.front();
  await x.signIn(one);
  await x.gone();

  const sign = (kind, content, tags = []) => `window.nostr.signEvent({ kind: ${kind}, content: ${JSON.stringify(content)}, created_at: ${Math.floor(Date.now() / 1000)}, tags: ${JSON.stringify(tags)} })`;
  const trust = (level = 'trusted', host = 'one.test') => x.ok({ type: 'COASTER_SET_LEVEL', pubkey: x.me, host, level });
  const site = async (host) => (await x.ok({ type: 'COASTER_GET_SITES' })).find((s) => s.host === host);
  const pending = async () => (await x.ok({ type: 'COASTER_GET_PENDING' })).head;
  // A silent answer comes at once. A card means it was asked.
  const silently = async (page, expression) => {
    const answer = await x.ask(page, expression);
    for (let i = 0; i < 60; i++) {
      if (await pending()) { await x.ok({ type: 'COASTER_REJECT_ALL_PENDING' }); await x.gone(); return 'asked'; }
      const r = await page.evaluate('window.__r');
      if (r) return r.error || 'silent';
      await sleep(50);
    }
    return answer(1);
  };

  await t.test('a double-click on one card does not answer the next', async () => {
    const target = (await x.targets()).find((i) => i.url.includes('sidepanel.html'));
    const mouse = await x.attachTarget(target.targetId);
    const click = async ([left, top], clickCount) => { for (const type of ['mousePressed', 'mouseReleased']) await mouse.cdp('Input.dispatchMouseEvent', { type, x: left, y: top, button: 'left', clickCount }); };
    await one.evaluate(`window.__two = [];
      window.nostr.nip44.encrypt('${x.bea}', 'hello').then(() => __two.push('sealed'), () => __two.push('not sealed'));
      setTimeout(() => window.webln.enable().then(() => window.webln.sendPayment('${invoice(4999)}')).then(() => __two.push('PAID'), () => __two.push('not paid')), 200); 0`);
    await x.card();
    await sleep(1200);
    const at = await x.evaluate(`(() => { const b = document.querySelector('#approval .primary').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
    await click(at, 1);
    await x.waitFor(`document.querySelector('#approval').innerText.includes('4,999')`);
    await click(at, 2);
    await sleep(900);
    assert.deepEqual(await one.evaluate('__two'), ['sealed']);
    assert.equal(wallet.paid.length, 0);
    const go = await x.evaluate(`(() => { const b = document.querySelector('#approval .primary').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
    await click(go, 1); // read, and meant
    for (let i = 0; i < 100 && (await one.evaluate('__two.length')) < 2; i++) await sleep(50);
    assert.deepEqual(await one.evaluate('__two'), ['sealed', 'PAID']);
    await x.gone();
  });

  await t.test('trust covers a few deletions, and never a request to vanish', async () => {
    await trust();
    assert.equal(await silently(one, sign(1, 'hello')), 'silent');
    assert.equal(await silently(one, sign(5, '', [['e', '0'.repeat(64)]])), 'silent');
    assert.equal(await silently(one, sign(5, '', Array.from({ length: 11 }, (_, i) => ['e', String(i).padStart(64, '0')]))), 'asked');
    assert.equal(await silently(one, sign(62, 'all of it', [['relay', 'ALL_RELAYS']])), 'asked');
  });

  await t.test('a request nobody had to answer does not put off the lock', async () => {
    await x.ok({ type: 'COASTER_SET_SETTINGS', settings: { autoLockMinutes: 30 } });
    await sleep(200);
    const due = () => x.evaluate(`chrome.alarms.get('coaster-auto-lock').then((a) => a && a.scheduledTime)`);
    const before = await due();
    assert.ok(before);
    await sleep(50);
    assert.equal(await silently(one, sign(1, 'still here')), 'silent');
    await sleep(300);
    assert.equal(await due(), before);
  });

  await t.test('plain http does not share what the https site was given', async () => {
    const plain = await x.openPage('http://one.test/');
    assert.equal(await plain.evaluate('location.protocol'), 'http:');
    await x.front();
    assert.equal(await silently(plain, sign(1, 'from the network')), 'asked');
  });

  await t.test('a sandboxed page is not the site that serves it', async () => {
    const boxed = await x.openPage('https://one.test/sandboxed');
    assert.equal(await boxed.evaluate('self.origin'), 'null');
    await x.front();
    assert.match(await silently(boxed, sign(1, 'uploaded')), /sandboxed/);
  });

  await t.test('two logins at once each get a card that names where they go', async () => {
    await trust('ask');
    const login = (path) => sign(27235, '', [['u', 'https://bank.example/' + path], ['method', 'DELETE']]);
    await one.evaluate(`${login('a')}.catch(() => {}); ${login('b')}.catch(() => {}); 0`);
    await x.waitFor(`document.querySelector('#approval').innerText.includes('bank.example')`);
    assert.equal((await pending()).groupIds.length, 1);
    await x.ok({ type: 'COASTER_REJECT_ALL_PENDING' });
    await x.gone();
    // Notes still go together, each with its event to look at.
    await one.evaluate(`${sign(1, 'first')}.catch(() => {}); ${sign(1, 'second')}.catch(() => {}); 0`);
    await x.waitFor(`document.querySelector('#approval').innerText.includes('Sign all 2')`);
    assert.equal(await x.evaluate(`[...document.querySelectorAll('#approval .about .disclosure button')].filter((b) => b.textContent === 'Show event').length`), 2);
    await x.ok({ type: 'COASTER_REJECT_ALL_PENDING' });
    await x.gone();
  });

  await t.test('taking an account off a site takes what it was allowed there', async () => {
    await trust();
    await x.ok({ type: 'COASTER_SET_BUDGET', pubkey: x.me, host: 'one.test', budgetSats: 1000 });
    await x.ok({ type: 'COASTER_REMOVE_SITE_ACCOUNT', host: 'one.test', pubkey: x.me });
    assert.equal(await site('one.test'), undefined);
    assert.equal(await silently(one, sign(1, 'again')), 'asked');
    wallet.paid.length = 0;
    assert.equal(await silently(one, `window.webln.enable().then(() => window.webln.sendPayment('${invoice(10)}'))`), 'asked');
    assert.equal(wallet.paid.length, 0);
  });

  await t.test('forgetting a site ends its reading of the wallet', async () => {
    const answer = await x.ask(one, 'window.webln.getBalance()');
    await x.press('Allow this session');
    assert.ok((await answer()).ok);
    await x.gone();
    assert.equal(await silently(one, 'window.webln.getBalance()'), 'silent');
    await x.ok({ type: 'COASTER_FORGET_SITE', host: 'one.test' });
    assert.equal(await silently(one, 'window.webln.getBalance()'), 'asked');
  });

  await t.test('the relay script in a page cannot read the storage', async () => {
    const said = await x.evaluate(`(async () => {
      const [tab] = await chrome.tabs.query({ url: 'https://one.test/' });
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: async () => {
        try { return Object.keys(await chrome.storage.local.get(null)).join() || 'nothing there'; } catch (e) { return 'refused'; }
      } });
      return r.result;
    })()`);
    assert.equal(said, 'refused');
  });
});
