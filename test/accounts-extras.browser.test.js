'use strict';
// Under the accounts: a reminder for a key only this browser has, and the active account's wallet.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startWithSites, sleep, PIN, SK } = require('./helpers/sites.js');
const { pretendWallet } = require('./helpers/wallet.js');
const TOP = '#sheets .sheet:last-child';

test('the backup reminder', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coaster-remind-'));
  t.after(() => { x.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await x.browser('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
  await x.reload();
  await x.front();
  await x.size();
  const reminder = () => x.evaluate(`(document.querySelector('.remind') || {}).innerText || ''`);
  const unsaved = () => x.ok({ type: 'COASTER_UNSAVED_KEYS' });
  const nameOf = async (pk) => (await x.ok({ type: 'COASTER_GET_STATE' })).accounts.find((a) => a.pubkey === pk).name;
  const create = async () => {
    await x.evaluate('CoasterUI.closeSheets()');
    const before = await unsaved();
    await x.press('Add account', '#view');
    await x.evaluate(`[...document.querySelectorAll('${TOP} .choices button')].find((b) => b.textContent.startsWith('Create')).click()`);
    await x.press('Create', TOP);
    await x.waitFor(`document.querySelector('${TOP} h1') && document.querySelector('${TOP} h1').textContent === 'Back up private key'`);
    return (await unsaved()).find((pk) => !before.includes(pk));
  };
  const show = async () => {
    await x.evaluate(`[...document.querySelectorAll('${TOP} form input')].filter((i) => i.offsetParent)[0].value = '${PIN}'`);
    await x.press('Show key', TOP);
    await x.waitFor(`!!document.querySelector('${TOP} .secret-text')`, 20000);
  };
  const savedSoon = async (pk) => { for (let i = 0; i < 50 && (await unsaved()).includes(pk); i++) await sleep(50); assert.ok(!(await unsaved()).includes(pk)); };

  await t.test('an imported key needs none', async () => { assert.equal(await reminder(), ''); assert.deepEqual(await unsaved(), []); });

  let first;
  await t.test('a new account skipped with Later is remembered, even after a reload', async () => {
    first = await create();
    await x.press('Later', TOP);
    assert.match(await reminder(), new RegExp('Back up ' + await nameOf(first)));
    await x.reload();
    await x.size();
    assert.match(await reminder(), /only in this browser/);
  });

  await t.test('looking at the key is not saving it; copying it is', async () => {
    await x.evaluate(`document.querySelector('.remind').click()`);
    await show();
    assert.deepEqual(await unsaved(), [first]);
    await x.evaluate(`navigator.clipboard.writeText = async () => { throw new Error('no'); }`);
    await x.press('Copy key', TOP);
    await sleep(300);
    assert.deepEqual(await unsaved(), [first], 'a copy that failed counted');
    await x.evaluate(`navigator.clipboard.writeText = async () => {}`);
    await x.press('Couldn’t copy', TOP);
    await savedSoon(first);
    await x.press('Done', TOP);
    assert.equal(await reminder(), '');
    assert.equal(await x.evaluate(`document.activeElement.textContent`), 'Accounts', 'focus was lost');
  });

  await t.test('so is selecting it and copying by hand, or downloading it', async () => {
    const second = await create();
    await show();
    await x.evaluate(`document.querySelector('${TOP} .secret-text').dispatchEvent(new ClipboardEvent('copy', { bubbles: true }))`);
    await savedSoon(second);
    const third = await create();
    await show();
    await x.evaluate(`window.showSaveFilePicker = async () => { throw new DOMException('', 'AbortError'); }`);
    await x.press('TXT', TOP);
    await sleep(300);
    assert.deepEqual(await unsaved(), [third], 'a canceled download counted');
    await x.evaluate('window.showSaveFilePicker = undefined');
    await x.press('TXT', TOP);
    await savedSoon(third);
  });

  await t.test('one at a time, and a vault covers them all', async () => {
    const a = await create();
    const b = await create();
    await x.press('Later', TOP);
    assert.equal(await x.evaluate(`document.querySelectorAll('.remind').length`), 1);
    await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: b });
    await x.reload();
    await x.size();
    assert.match(await reminder(), new RegExp(await nameOf(b)), 'the active account comes first');
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'remind.png', { width: 360, height: 640 });
    await x.evaluate(`document.querySelector('.top .icon-btn:has(.icon-sliders)').click()`);
    await x.evaluate(`[...document.querySelectorAll('${TOP} .row-link')].find((r) => r.textContent.startsWith('Export a vault')).click()`);
    await x.evaluate(`document.querySelector('${TOP} form input').value = '${PIN}'`);
    await x.press('Continue', TOP);
    await x.waitFor(`document.querySelectorAll('${TOP} form input').length === 2`);
    await x.evaluate(`['long password', 'long password'].forEach((v, i) => { document.querySelectorAll('${TOP} form input')[i].value = v; })`);
    await x.press('Export', TOP);
    await savedSoon(a);
    await savedSoon(b);
    await x.waitFor(`!document.querySelector('.remind')`);
  });

  await t.test('removing the account forgets it', async () => {
    const pk = await create();
    await x.ok({ type: 'COASTER_REMOVE_ACCOUNT', pubkey: pk, pin: PIN });
    assert.deepEqual(await unsaved(), []);
  });
  assert.deepEqual(x.errors, []);
});

test('the wallet line', { timeout: 90000 }, async (t) => {
  const mine = pretendWallet('0a'.repeat(32));
  const other = pretendWallet('0b'.repeat(32), { balance: 777 });
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (e, r) => { mine.onEvent(e, r); other.onEvent(e, r); } } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
  const fresh = async () => { await x.reload(); await x.front(); await x.size(); };
  const card = `document.querySelector('.wallet-line')`;
  const reads = (n) => x.waitFor(`${card} && !${card}.hidden && ${card}.querySelector('strong').textContent === '${n}'`);
  const shot = async (n) => { if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + n + '.png', { width: 360, height: 640 }); };

  await t.test('no wallet, no line', async () => {
    await fresh();
    await sleep(400);
    assert.equal(await x.evaluate(`${card}.offsetParent === null`), true);
    // With no wallet and no check, the outline alone marks the active account, in both looks.
    for (const mode of ['', 'blackout']) {
      await x.evaluate(`document.documentElement.dataset.mode = '${mode}'`);
      const [on, off] = await x.evaluate(`[...document.querySelectorAll('.cards > .item')].map((r) => getComputedStyle(r).borderTopColor)`);
      assert.notEqual(on, off);
      await shot('no-wallet' + mode);
    }
    await x.evaluate(`delete document.documentElement.dataset.mode`);
  });

  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: mine.connection(x.relay.url, '0c'.repeat(32)) });
  await t.test('the row does not wait to hear about the wallet: it is there with the account, its balance to come', async () => {
    await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.bea });
    await fresh();
    // Nothing the panel asks about a wallet is answered.
    await x.evaluate(`(() => { self.held = /^COASTER_WALLET_/; const send = chrome.runtime.sendMessage.bind(chrome.runtime); chrome.runtime.sendMessage = (m, ...rest) => (self.held.test(m.type) ? undefined : send(m, ...rest)); })()`);
    assert.equal(await x.evaluate(`${card}.hidden`), true, 'a row for an account with no wallet');
    const press = `[...document.querySelectorAll('.cards > .item')].find((e) => e.dataset.pubkey === '${x.me}').querySelector('.item-main').click()`;
    await x.evaluate(press); await sleep(700); await x.evaluate(press); // and again to confirm
    await x.waitFor(`${card} && !${card}.hidden`, 5000);
    assert.deepEqual(await x.evaluate(`[${card}.querySelector('strong').textContent, ${card}.querySelectorAll('button').length]`), ['…', 4]);
    // Something moves where the number will be, and the "…" under it is not seen.
    const bar = `(() => { const e = ${card}.querySelector('strong'), s = getComputedStyle(e, '::before'); return [e.classList.contains('wait-bar'), s.animationName, getComputedStyle(e).color, e.getBoundingClientRect().width > 40]; })()`;
    assert.deepEqual(await x.evaluate(bar), [true, 'balance-pulse', 'rgba(0, 0, 0, 0)', true]);
    assert.doesNotMatch(await x.evaluate(`${card}.innerText`), /sats/, 'a unit with no number');
    assert.equal(await x.evaluate(`${card}.querySelectorAll('.balance-amount .icon').length`), 0);
    await shot('waiting');
    // The Wallet tab the same, knowing the wallet and not yet its balance.
    await x.evaluate(`self.held = /^COASTER_WALLET_(BALANCE|HISTORY)/; 0`);
    await x.evaluate(`[...document.querySelectorAll('.tabs button')][3].click()`);
    await x.waitFor(`document.querySelector('.balance > strong')`, 5000);
    const big = await x.evaluate(`(() => { const e = document.querySelector('.balance > strong'); return [e.textContent, e.className]; })()`);
    assert.deepEqual(big, ['…', 'wait-bar']);
    assert.doesNotMatch(await x.evaluate(`document.querySelector('.balance').innerText`), /sats/);
    await shot('waiting-tab');
  });

  await t.test('the balance, asked for once however often the page is drawn', async () => {
    mine.asked = 0;
    await fresh();
    await reads('50,000');
    assert.equal(await x.evaluate(`document.querySelectorAll('.wait-bar').length`), 0, 'the bar outlived the wait');
    assert.match(await x.evaluate(`${card}.innerText`), /50,000 sats/);
    await x.evaluate(`document.querySelectorAll('.tabs button')[1].click(); document.querySelectorAll('.tabs button')[0].click(); document.querySelectorAll('.tabs button')[0].click()`);
    await reads('50,000');
    await sleep(400);
    assert.equal(mine.asked, 1);
    await shot('card');
    assert.deepEqual(await x.evaluate(`[...document.querySelectorAll('.item')].map((r) => [!!r.querySelector('.icon-check'), r.querySelector('.item-main').getAttribute('aria-pressed')])`), [[false, 'true'], [false, 'false']]);
    await x.evaluate(`document.querySelector('.pill').click()`);
    await shot('switcher');
    await x.evaluate(`document.querySelector('.pill').click()`);
    const [words, number] = await x.evaluate(`[...${card}.querySelectorAll('.balance-amount > span, strong')].map((e) => e.getBoundingClientRect().height)`);
    assert.ok(words < 30 && number < 30, 'the balance takes more than one line: ' + [words, number]);
    await x.evaluate(`document.documentElement.dataset.mode = 'blackout'`);
    await shot('card-blackout');
    await x.evaluate(`delete document.documentElement.dataset.mode`);
  });

  await t.test('it follows a payment', async () => {
    mine.balance = 49000;
    await x.worker(`chrome.runtime.sendMessage({ type: 'COASTER_EVENT', event: 'walletChanged' }).catch(() => {}); 0`);
    await reads('49,000');
  });

  await t.test('hiding it hides it on the Wallet tab too', async () => {
    await x.evaluate(`${card}.querySelector('.icon-btn').click()`);
    await reads('•••');
    await x.press('Wallet', '.tabs');
    await x.waitFor(`document.querySelector('.balance strong') && document.querySelector('.balance strong').textContent === '•••'`);
    await x.evaluate(`document.querySelector('.balance .icon-btn').click()`);
    await x.waitFor(`document.querySelector('.balance strong').textContent === '49,000'`);
    await x.press('Accounts', '.tabs');
    await reads('49,000');
  });

  await t.test('changing tab right after hiding does not show the balance', async () => {
    const strong = await x.evaluate(`(() => {
      const tab = (n) => [...document.querySelectorAll('.tabs button')].find((b) => b.textContent === n).click();
      ${card}.querySelector('.icon-btn').click(); tab('Sites'); tab('Accounts');
      return ${card}.querySelector('strong').textContent;
    })()`);
    assert.equal(strong, '•••');
    await x.evaluate(`${card}.querySelector('.icon-btn').click()`);
    await reads('49,000');
  });

  await t.test('Send and Receive open from it', async () => {
    for (const label of ['Send', 'Receive']) {
      await x.evaluate(`${card}.querySelector('[aria-label="${label}"]').click()`);
      assert.equal(await x.evaluate(`document.querySelector('${TOP} h1').textContent`), label);
      await x.evaluate('CoasterUI.closeSheets()');
    }
  });

  await t.test('it sits in the active account’s row, fits a large balance, and opens the wallet', async () => {
    mine.balance = 2100000000;
    await fresh();
    await reads('2,100,000,000'); // still whole at 360
    mine.balance = 21000000000000;
    await fresh();
    // Too long for the row, it is shortened, with the whole of it on hover; and whole again with room.
    await reads('21T');
    assert.equal(await x.evaluate(`${card}.querySelector('strong').title`), '21,000,000,000,000 sats');
    await x.screenshot(require('node:os').devNull, { width: 480, height: 640 });
    await reads('21,000,000,000,000');
    assert.equal(await x.evaluate(`${card}.querySelector('strong').title`), '');
    await x.screenshot(require('node:os').devNull, { width: 360, height: 640 });
    await reads('21T');
    await shot('large');
    assert.equal(await x.evaluate(`${card}.closest('.item').dataset.pubkey`), x.me);
    const boxes = await x.evaluate(`[...${card}.children].filter((e) => e.offsetParent).map((e) => { const r = (e.querySelector('span') || e).getBoundingClientRect(); return [r.left, r.right, r.top]; })`);
    for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i][0] >= boxes[i - 1][1] - 0.5, JSON.stringify(boxes));
    assert.ok(boxes.at(-1)[1] <= 360);
    assert.ok(await x.evaluate(`${card}.querySelector('strong').getBoundingClientRect().height`) < 30, 'the number is broken over two lines');
    await x.evaluate(`${card}.querySelector('.balance-amount').click()`);
    assert.equal(await x.evaluate(`document.querySelector('.tabs [aria-current]').textContent + document.activeElement.textContent`), 'WalletWallet');
    mine.balance = 49000;
    const now = Math.floor(Date.now() / 1000);
    mine.history = [{ type: 'incoming', amount: 21000, description: 'Lunch', settled_at: now - 120 }, { type: 'outgoing', amount: 5000000, description: '', settled_at: now - 7200 }];
    await x.waitFor(`!!document.querySelector('.balance [title="Refresh"]')`);
    await x.evaluate(`document.querySelector('.balance [title="Refresh"]').click()`);
    await x.waitFor(`document.querySelector('.balance strong').textContent === '49,000'`);
    // Which way each went, in a circle; the buttons are squares.
    assert.deepEqual(await x.evaluate(`[...document.querySelectorAll('.list .way')].map((e) => [e.querySelector('.icon').getAttribute('class'), getComputedStyle(e).borderRadius])`), [['icon icon-down', '50%'], ['icon icon-up', '50%']]);
    await shot('history');
    await x.evaluate(`document.documentElement.dataset.mode = 'blackout'`);
    await shot('history-blackout');
    await x.evaluate(`delete document.documentElement.dataset.mode`);
  });

  await t.test('Send says what there is to send, unless it is hidden', async () => {
    const have = () => x.evaluate(`document.querySelector('${TOP} .have').textContent`);
    await x.press('Send', '#view');
    assert.equal(await have(), 'Balance: 49,000 sats');
    // As easy to read here as on the Accounts tab.
    assert.equal(await x.evaluate(`getComputedStyle(document.querySelector('${TOP} .have strong')).fontSize`), '18px');
    assert.equal(await x.evaluate(`document.querySelector('${TOP}').matches('.card-sheet')`), true, 'not a card');
    await shot('send');
    await x.evaluate('CoasterUI.closeSheets()');
    await x.evaluate(`document.querySelector('.balance .icon-btn').click()`);
    await x.press('Send', '#view');
    assert.equal(await have(), '');
    await x.evaluate('CoasterUI.closeSheets()');
    await x.evaluate(`document.querySelector('.balance .icon-btn').click()`);
  });

  await t.test('a silent wallet leaves the last balance showing', async () => {
    mine.silent = true;
    await fresh();
    await reads('49,000');
    mine.silent = false;
  });

  await t.test('each account shows its own, and a replaced wallet’s balance is dropped', async () => {
    await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.bea });
    await fresh();
    await sleep(400);
    assert.equal(await x.evaluate(`${card}.hidden`), true);
    other.silent = true;
    await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, force: true, connection: other.connection(x.relay.url, '0d'.repeat(32)) });
    assert.equal((await x.ok({ type: 'COASTER_WALLET_META', pubkey: x.me })).sats, null);
    other.silent = false;
    await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
    await fresh();
    await reads('777');
  });

  await t.test('locking forgets the number', async () => {
    await x.ok({ type: 'COASTER_LOCK' });
    await sleep(200);
    assert.deepEqual(await x.worker(`chrome.storage.session.get(null).then((all) => Object.keys(all).filter((k) => k.startsWith('coaster_balance')))`), []);
    await x.ok({ type: 'COASTER_UNLOCK', pin: PIN });
  });

  await t.test('Settings turns it off, and the wallet is then left alone', async () => {
    await fresh();
    await reads('777');
    await x.evaluate(`document.querySelector('.top .icon-btn:has(.icon-sliders)').click()`);
    await x.waitFor(`!!document.querySelector('${TOP} .switch')`);
    await shot('settings');
    await x.evaluate(`[...document.querySelectorAll('${TOP} .toggle')].find((r) => r.textContent.startsWith('Wallet on')).querySelector('input').click()`);
    await x.waitFor(`!${card}`);
    other.asked = 0;
    await fresh();
    await sleep(500);
    assert.equal(await x.evaluate(`!!${card}`), false);
    assert.equal(other.asked, 0);
  });
  assert.deepEqual(x.errors, []);
});
