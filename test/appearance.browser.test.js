'use strict';
// Blackout removes every color but the muted red of a warning, on every screen it can reach.
// People are not the interface: their names stay light and their pictures keep their color.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, sleep } = require('./helpers/sites.js');
const { pretendWallet, invoice } = require('./helpers/wallet.js');

// Everything on screen, warnings aside, whose computed color is not a gray, and pictures not drained of theirs.
const COLORED = `(() => {
  const gray = (v) => { const m = /rgba?\\(([\\d.]+), ([\\d.]+), ([\\d.]+)(?:, ([\\d.]+))?/.exec(v); return !m || m[4] === '0' || (m[1] === m[2] && m[2] === m[3]); };
  const out = [];
  for (const e of document.querySelectorAll('body, body *')) {
    if (!e.getClientRects().length || e.matches('.danger, .danger h2, .danger h2 *')) continue;
    for (const pseudo of [null, '::before']) {
      const s = getComputedStyle(e, pseudo);
      if (pseudo && s.content === 'none') continue;
      for (const p of ['color', 'backgroundColor', 'borderTopColor', 'borderBottomColor', 'outlineColor', 'accentColor', 'textDecorationColor']) if (!gray(s[p])) out.push([e.tagName, e.className, p, s[p]].join(' '));
    }
    if (e.tagName === 'IMG' && !e.closest('.avatar') && getComputedStyle(e).filter === 'none') out.push('IMG ' + e.className);
  }
  return out;
})()`;

// The contrast of every piece of text against what is really behind it: [ratio, text]. Disabled
// buttons are exempt in WCAG. Placeholders count. What shows through a translucent card is `room`,
// the brightest shade there is, or the page's own color without one.
const contrast = (room = null) => `(() => {
  const room = ${JSON.stringify(room)};
  const rgb = (v) => { const m = /rgba?\\(([\\d.]+), ([\\d.]+), ([\\d.]+)(?:, ([\\d.]+))?/.exec(v); return { c: [+m[1], +m[2], +m[3]], a: m[4] === undefined ? 1 : +m[4] }; };
  const lum = (c) => c.map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((n, x, i) => n + x * [0.2126, 0.7152, 0.0722][i], 0);
  const out = [];
  for (const e of document.querySelectorAll('body *')) {
    if (!e.getClientRects().length || e.closest('.sr-only, option, [inert]') || e.matches(':disabled')) continue;
    const words = e.matches('input') ? e.placeholder : [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data.trim()).join('');
    if (!words) continue;
    const layers = [];
    for (let b = e; b; b = b.parentElement) { const l = rgb(getComputedStyle(b).backgroundColor); if (b === document.body && room) l.c = room; if (l.a) layers.push(l); if (l.a === 1) break; }
    const behind = layers.reduceRight((under, l) => l.c.map((v, i) => v * l.a + under[i] * (1 - l.a)), [0, 0, 0]);
    const [x, y] = [lum(rgb(getComputedStyle(e, e.matches('input') ? '::placeholder' : null).color).c), lum(behind)].sort((p, q) => q - p);
    out.push([(x + 0.05) / (y + 0.05), words.slice(0, 40), !!e.closest('.name, .avatar')]);
  }
  return out;
})()`;

// The brightest shade in the room itself: a picture of the page with everything on it hidden.
// `gray` allows one step in 255, which decoding the texture can add.
async function brightest(x, os = require('node:os'), fs = require('node:fs'), path = require('node:path')) {
  const file = path.join(os.tmpdir(), 'coaster-room-' + process.pid + '.png');
  await x.evaluate(`(() => { const s = document.createElement('style'); s.id = 'bare'; s.textContent = 'body * { visibility: hidden !important }'; document.head.append(s); })()`);
  await x.screenshot(file);
  await x.evaluate(`document.getElementById('bare').remove()`);
  const data = fs.readFileSync(file).toString('base64');
  fs.unlinkSync(file);
  return x.evaluate(`(async () => {
    const lum = (c) => [0.2126, 0.7152, 0.0722].reduce((n, w, i) => { const v = c[i] / 255; return n + w * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0);
    const img = new Image(); img.src = 'data:image/png;base64,${data}'; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let max = -1; let rgb = null; let gray = true;
    for (let i = 0; i < d.length; i += 4) { const l = lum(d.subarray(i, i + 3)); if (l > max) { max = l; rgb = [...d.subarray(i, i + 3)]; } if (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 1) gray = false; }
    const of = (name) => { const p = document.createElement('i'); p.style.color = 'var(' + name + ')'; document.body.append(p); const v = getComputedStyle(p).color.match(/\\d+/g).map(Number); p.remove(); return (lum(v) + 0.05) / (max + 0.05); };
    return { rgb, gray, text: of('--text'), muted: of('--muted'), edge: of('--edge') };
  })()`);
}
const readable = (room, where) => {
  const said = where + ': ' + JSON.stringify(room);
  assert.ok(room.text >= 4.5 && room.muted >= 4.5, said);
  assert.ok(room.edge >= 3, said);
};

test('Dimmed and Blackout', { timeout: 60000 }, async (t) => {
  const w = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (e, r) => w.onEvent(e, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_WALLET_CONNECT', pubkey: x.me, connection: w.connection(x.relay.url, '0c'.repeat(32)) });
  const one = await x.openPage('https://one.test/');
  await x.reload();
  await x.front();
  await x.signIn(one);
  await x.gone();
  assert.notDeepEqual(await x.evaluate(COLORED), [], 'the check sees no color in Dimmed either, so it proves nothing');

  // Every screen: enough contrast to read, and in Blackout no more than that needs.
  let people = 0;
  const check = async (where, blackout = true, room = null) => {
    if (blackout) assert.deepEqual(await x.evaluate(COLORED), [], where);
    const all = await x.evaluate(contrast(room));
    assert.ok(all.length > 2, where + ': nothing was measured');
    assert.deepEqual(all.filter(([r]) => r < 4.5), [], where + ': too faint');
    if (!blackout) return;
    assert.deepEqual(all.filter(([r, , person]) => !person && r > 5.2), [], where + ': brighter than it needs to be');
    assert.deepEqual(all.filter(([r, , person]) => person && r < 10), [], where + ': a name too dark to see');
    people += all.filter((a) => a[2]).length;
  };
  const lit = await brightest(x);
  console.log('candle', JSON.stringify(lit));
  readable(lit, 'by the candle');
  for (const tab of ['Sites', 'Activity', 'Wallet', 'Accounts']) {
    await x.press(tab, '.tabs');
    await sleep(400);
    await check('Dimmed ' + tab, false, lit.rgb);
  }

  await x.evaluate(`document.querySelector('.icon-btn[title="Settings"]').click()`);
  await x.evaluate(`[...document.querySelectorAll('.sheet .choice label')].find((l) => l.textContent === 'Blackout').click()`);
  await x.waitFor(`document.documentElement.dataset.mode === 'blackout'`);
  await check('Settings');
  await x.reload();
  const out = await brightest(x);
  console.log('blackout', JSON.stringify(out));
  readable(out, 'with the candle out');
  assert.equal(out.gray, true);
  assert.equal(await x.evaluate('getComputedStyle(document.body).backgroundColor'), 'rgb(0, 0, 0)');
  for (const tab of ['Accounts', 'Sites', 'Activity', 'Wallet']) {
    await x.press(tab, '.tabs');
    await sleep(400);
    await check(tab);
  }
  // The backup sheet, then the wallet tab and the quick start of an account with no wallet.
  const shot = async (name) => { if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + name + '.png', { width: 360, height: 640 }); };
  await x.evaluate(`document.querySelector('.wallet-rows .row-link').click()`);
  await x.waitFor(`document.querySelector('.sheet .backup-state svg')`, 20000);
  await check('the wallet backup');
  await shot('dark-backup');
  await x.evaluate('CoasterUI.closeSheets()');
  await x.evaluate(`document.querySelector('#view > .lockup').click()`);
  await check('About');
  await shot('dark-about');
  await x.evaluate('CoasterUI.closeSheets()');
  assert.equal(await x.evaluate(`(() => { const i = document.createElement('img'); document.querySelector('.top .avatar').append(i); const f = getComputedStyle(i).filter; i.remove(); return f; })()`), 'none', 'a picture lost its color');
  // The logo standing in for a missing picture belongs to the person; the app's own goes gray.
  const mark = (where) => x.evaluate(`getComputedStyle(document.querySelector('${where} .mark')).filter`);
  assert.equal(await mark('.top .avatar'), 'none', 'a default picture lost its color');
  assert.notEqual(await mark('.lockup'), 'none', 'the logo kept its color');
  const now = Math.floor(Date.now() / 1000);
  for (const [name, ask] of [
    ['a warning', `window.nostr.signEvent({ kind: 1, created_at: ${now}, tags: [], content: '<script>alert(1)</script>' })`],
    ['a payment', `window.webln.enable().then(() => window.webln.sendPayment('${invoice(21)}'))`],
  ]) {
    await x.ask(one, ask);
    await x.card();
    if (name === 'a warning') assert.equal(await x.evaluate(`getComputedStyle(document.querySelector('.danger h2')).color`), 'rgb(187, 97, 88)');
    await check(name);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + (name === 'a warning' ? 'warn' : 'pay') + '.png', { width: 360, height: 640 });
    await x.press('Reject');
    await x.gone();
  }
  if (process.env.SHOTS) {
    for (const tab of ['Accounts', 'Wallet']) { await x.press(tab, '.tabs'); await sleep(500); await x.screenshot(process.env.SHOTS + tab + '.png', { width: 360, height: 640 }); }
    await x.evaluate(`document.querySelector('.icon-btn[title="Settings"]').click()`); await x.screenshot(process.env.SHOTS + 'set.png', { width: 360, height: 640 });
  }
  await x.evaluate('CoasterUI.closeSheets()');
  await x.ok({ type: 'COASTER_WALLET_DISCONNECT', pubkey: x.me });
  await x.press('Accounts', '.tabs');
  await x.press('Wallet', '.tabs');
  await x.press('Quick start with Rizful', '#view');
  await sleep(400);
  await check('Rizful');
  await shot('dark-rizful');
  await x.evaluate('CoasterUI.closeSheets()');
  await check('no wallet');
  await x.ok({ type: 'COASTER_LOCK' });
  await x.waitFor(`!!document.querySelector('.unlock')`);
  await x.evaluate(`CoasterUI.toast('Done'); CoasterUI.toast('Not done', 'error')`);
  await sleep(500);
  await check('the lock screen, with toasts');
  assert.ok(people > 5, 'no names were measured');
  assert.deepEqual(x.errors, []);
});
