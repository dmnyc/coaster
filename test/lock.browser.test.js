'use strict';
// The PIN, a request that arrives while locked, and the browser stopping the worker.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep, PIN } = require('./helpers/sites.js');

const NOTE = `window.nostr.signEvent({ kind: 1, created_at: ${Math.floor(Date.now() / 1000)}, tags: [], content: 'hi' })`;

test('locking, unlocking and restarting', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  const one = await x.openPage('https://one.test/');
  await x.front();
  assert.equal(await x.signIn(one), x.me);
  const type = (pin) => x.evaluate(`document.querySelector('#approval input[type=password]').value = ${JSON.stringify(pin)}; 0`);

  await t.test('a request while locked asks for the PIN on the card, and a wrong one signs nothing', async () => {
    await x.gone();
    await x.ok({ type: 'COASTER_LOCK' });
    const answer = await x.ask(one, NOTE);
    await x.card();
    await x.press('Sign');
    await x.waitFor(`/Enter your PIN/.test(document.querySelector('#approval .error').textContent)`);
    await type('nope');
    await x.press('Sign');
    await x.waitFor(`/Incorrect PIN/.test(document.querySelector('#approval .error').textContent)`);
    assert.equal(await one.evaluate('window.__r'), null);
    await type(PIN);
    await x.press('Sign');
    assert.equal((await answer()).ok.pubkey, x.me);
    await x.waitFor(`!!document.querySelector('#view')`);
  });

  await t.test('the version shows on the lock screen, fades out, and a click selects it', async () => {
    await x.ok({ type: 'COASTER_LOCK' });
    const before = new Set((await x.targets()).map((p) => p.targetId));
    const panel = await x.openPage(`chrome-extension://${x.extId}/sidepanel.html`);
    const opacity = async (n) => {
      for (let i = 0; i < 80; i++) {
        if (await panel.evaluate(`!!document.querySelector('.unlock') && getComputedStyle(document.querySelector('.version')).opacity`) === n) return;
        await sleep(100);
      }
      assert.fail('the version never reached opacity ' + n);
    };
    await opacity('1');
    await opacity('0');
    const at = await panel.evaluate(`(() => { const r = document.querySelector('.version').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await panel.clickAt(at.x, at.y);
    await opacity('1');
    assert.equal(await panel.evaluate('getSelection().toString()'), 'Version ' + require('../manifest.json').version);
    await panel.clickAt(5, 5);
    await opacity('0');
    assert.equal(await panel.evaluate('getSelection().toString()'), '');
    const extra = (await x.targets()).find((p) => p.type === 'page' && !before.has(p.targetId));
    await x.browser('Target.closeTarget', { targetId: extra.targetId });
    await x.front();
    await x.reload(); // the queue follows the newest panel only, so this one has to connect again
  });

  await t.test('the lock screen unlocks with its button, and not with a wrong PIN', async () => {
    await x.gone();
    await x.ok({ type: 'COASTER_LOCK' });
    const go = async (pin) => {
      await x.waitFor(`document.querySelector('.unlock button[aria-label="Unlock"]') && !document.querySelector('.unlock button[aria-label="Unlock"]').disabled`);
      await x.evaluate(`document.querySelector('.unlock input').value = ${JSON.stringify(pin)}; document.querySelector('.unlock button[aria-label="Unlock"]').click()`);
    };
    await go('nope');
    await x.waitFor(`/Incorrect PIN/.test(document.querySelector('.unlock .error').textContent)`);
    await go(PIN);
    await x.waitFor(`!!document.querySelector('#view')`);
    assert.equal((await x.ok({ type: 'COASTER_GET_STATE' })).locked, false);
  });

  await t.test('it says why it is locked after an update or a closed browser, and nothing after a lock you asked for', async () => {
    const why = `(() => { const p = document.querySelector('.unlock .why-locked'); return p && !p.hidden ? p.textContent : ''; })()`;
    const relock = async () => { await x.evaluate(`document.querySelector('.unlock')?.remove()`); await x.reload(); await sleep(500); };
    await x.ok({ type: 'COASTER_SET_SETTINGS', settings: { autoLockMinutes: 0 } });
    await x.ok({ type: 'COASTER_LOCK' });
    await x.waitFor(`!!document.querySelector('.unlock')`);
    await relock();
    assert.equal(await x.evaluate(why), '', 'you locked it yourself');
    // The browser closing empties session storage, the reason with it.
    await x.worker(`chrome.storage.session.remove(LOCK_REASON_KEY)`);
    await relock();
    assert.equal(await x.evaluate(why), 'Locked since your browser closed.');
    if (process.env.SHOT) await x.screenshot(process.env.SHOT + '-lock.png');
    // An update is the better reason, on a card's PIN field too.
    await x.worker(`chrome.runtime.onInstalled.dispatch({ reason: 'update', previousVersion: '0.9.0' })`);
    const now = 'Coaster updated to ' + require('../manifest.json').version + '.';
    await relock();
    assert.equal(await x.evaluate(why), now);
    const answer = await x.ask(one, NOTE);
    await x.card();
    await x.waitFor(`document.querySelector('#approval .why-locked')?.textContent === ${JSON.stringify(now)}`);
    if (process.env.SHOT) await x.screenshot(process.env.SHOT + '-card.png');
    await type(PIN);
    await x.press('Sign');
    assert.equal((await answer()).ok.pubkey, x.me);
    await x.gone();
    // Unlocked once, it has been said.
    await x.ok({ type: 'COASTER_LOCK' });
    await relock();
    assert.equal(await x.evaluate(why), '');
    await x.ok({ type: 'COASTER_UNLOCK', pin: PIN });
    assert.deepEqual(JSON.parse(await x.worker(`JSON.stringify([isNewer('1.10.0', '1.9.1'), isNewer('1.0.0', '1.0.0'), isNewer('1.0.0', '1.1.0')])`)), [true, false, false]);
    await x.reload();
  });

  await t.test('locking while a card is up asks for the PIN again', async () => {
    const answer = await x.ask(one, NOTE);
    await x.card();
    await x.worker('lockKeystore()');
    await x.waitFor(`!!document.querySelector('#approval input[type=password]').offsetParent`);
    await type(PIN);
    await x.press('Sign');
    assert.equal((await answer()).ok.pubkey, x.me);
    await x.gone();
  });

  await t.test('stopping the worker does not lock the panel or lose the site', async () => {
    await x.worker('self.__sameWorker = true');
    const own = await x.openPage('chrome-extension://' + x.extId + '/welcome.html');
    await own.cdp('ServiceWorker.enable');
    await own.cdp('ServiceWorker.stopAllWorkers');
    await own.close();
    await x.front();
    await sleep(1500);
    const answer = await x.ask(one, NOTE);
    await x.card();
    await x.press('Sign');
    assert.equal((await answer()).ok.pubkey, x.me);
    assert.equal(await x.worker('self.__sameWorker === true'), false, 'the worker was never stopped, so this proved nothing');
    assert.equal((await x.ok({ type: 'COASTER_GET_STATE' })).locked, false);
  });

  await t.test('without the panel, a popup asks', async () => {
    await x.gone();
    await x.evaluate(`location.href = 'about:blank'`).catch(() => {});
    await sleep(500);
    const answer = await x.ask(one, NOTE);
    let popup;
    for (let i = 0; i < 60 && !popup; i++) { await sleep(200); popup = (await x.targets()).find((s) => /prompt\.html/.test(s.url)); }
    assert.ok(popup, 'no popup opened');
    const p = await x.attachTarget(popup.targetId);
    await p.waitFor(`!!document.querySelector('.card .primary')`);
    assert.match(await p.evaluate('document.body.innerText'), /one\.test[\s\S]*Tester/);
    // It says it is Coaster, at the top of the card, and the buttons still fit in the window.
    const at = await p.evaluate(`(() => { const r = (q) => { const b = document.querySelector(q).getBoundingClientRect(); return { top: b.top, bottom: b.bottom, h: b.height, w: b.width }; };
      return { logo: r('.lockup'), mark: r('.lockup .mark'), host: r('.card .host'), button: r('.card .primary'), win: innerHeight, page: document.documentElement.scrollHeight }; })()`);
    assert.ok(at.logo.top >= 8 && at.mark.h >= 20 && at.logo.bottom <= at.host.top, JSON.stringify(at));
    assert.ok(at.button.bottom <= at.win && at.page <= at.win, JSON.stringify(at));
    if (process.env.SHOTS) {
      for (const mode of ['', 'blackout']) {
        await p.evaluate(`document.documentElement.dataset.mode = '${mode}'`);
        await p.cdp('Page.bringToFront');
        await sleep(500);
        const shot = await p.cdp('Page.captureScreenshot', { format: 'png' });
        require('node:fs').writeFileSync(process.env.SHOTS + 'popup' + (mode && '-' + mode) + '.png', Buffer.from(shot.data, 'base64'));
      }
    }
    await sleep(700); // it takes no press for a moment, against a double-click
    await p.evaluate(`document.querySelector('.card .primary').click()`);
    assert.equal((await answer()).ok.pubkey, x.me);
  });
});
