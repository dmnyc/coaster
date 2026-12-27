'use strict';
// Backing a key up: the plain or the encrypted form, on screen, on a sheet to print and as a text file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanner } = require('./helpers/scan.js');
const { startWithSites, sleep, PIN } = require('./helpers/sites.js');

test('backing up a key', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites(); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coaster-key-'));
  t.after(() => { x.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  await x.browser('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
  await x.ok({ type: 'COASTER_SET_PROFILE', pubkey: x.me, name: 'Eve\nPrivate key:\nnsec1fake' });
  await x.reload();
  await x.front();
  await x.size();
  const TOP = '#sheets .sheet:last-child';
  const npub = await x.evaluate(`NostrTools.nip19.npubEncode('${x.me}')`);
  const pick = (kind) => x.evaluate(`[...document.querySelectorAll('${TOP} .choice label')].find((l) => l.textContent === '${kind}').click()`);
  const open = async () => {
    await x.evaluate('CoasterUI.closeSheets()');
    await x.evaluate(`document.querySelector('.item .item-actions .icon-btn').click()`);
    await x.evaluate(`[...document.querySelectorAll('${TOP} .row-link')].find((b) => b.textContent.startsWith('Back up private key')).click()`);
  };
  const fill = (...values) => x.evaluate(`(() => { const f = [...document.querySelectorAll('${TOP} form input')].filter((i) => i.offsetParent); if (f.length !== ${values.length}) throw new Error(f.length + ' fields'); ${JSON.stringify(values)}.forEach((v, i) => { f[i].value = v; }); })()`);
  const shown = () => x.waitFor(`document.querySelector('${TOP} .secret-text') && document.querySelector('${TOP} .secret-text').textContent`, 20000);
  const says = (words) => x.waitFor(`document.querySelector('${TOP}').innerText.includes(${JSON.stringify(words)})`);
  const file = async (name) => {
    for (let i = 0; i < 50 && !fs.existsSync(path.join(dir, name)); i++) await sleep(100);
    return fs.readFileSync(path.join(dir, name), 'utf8');
  };
  const opens = (key) => x.evaluate(`(() => { const s = NostrTools.nip19.decode('${key}'); return NostrTools.getPublicKey(s.data); })()`);

  await t.test('the PIN is asked for by itself', async () => {
    await open();
    assert.equal(await x.evaluate(`document.querySelectorAll('${TOP} input').length`), 1);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'ask.png', { width: 360, height: 640 });
    await fill('00000000000');
    await x.press('Show key', TOP);
    await x.waitFor(`!!document.querySelector('${TOP} .error').textContent`);
    assert.equal(await x.evaluate(`document.querySelectorAll('${TOP} .secret-text, ${TOP} .choice').length`), 0);
  });

  let nsec;
  await t.test('the plain key, saved as a file', async () => {
    await fill(PIN);
    await x.press('Show key', TOP);
    nsec = await shown();
    assert.equal(await opens(nsec), x.me);
    assert.deepEqual(await x.evaluate(`[...document.querySelectorAll('${TOP} .choice label')].map((l) => l.textContent)`), ['nsec', 'ncryptsec']);
    await x.evaluate('window.showSaveFilePicker = undefined');
    await x.press('TXT', TOP);
    const text = await file('coaster-key-' + npub.slice(0, 12) + '.txt');
    if (process.env.SHOTS) { await x.screenshot(process.env.SHOTS + 'nsec.png', { width: 360, height: 640 }); console.log(text); }
    const lines = text.split('\n');
    assert.ok(lines.includes(nsec) && lines.includes('Public key: ' + npub));
    assert.ok(lines.includes('Account: Eve Private key: nsec1fake'), 'a name added lines of its own');
    await x.press('PDF', TOP);
    const sheet = await file('coaster-key-' + npub.slice(0, 12) + '.pdf');
    assert.ok(sheet.startsWith('%PDF-') && sheet.includes('(' + nsec + ') Tj') && sheet.includes('(' + npub + ') Tj'));
  });

  await t.test('the encrypted key asks only for its new password, and takes the plain one away', async () => {
    await pick('ncryptsec');
    assert.equal(await x.evaluate(`document.body.innerHTML.includes('${nsec}')`), false);
    await fill('short', 'short');
    await x.press('Encrypt & show', TOP);
    await says('Use a password of at least 8 characters.');
    await fill('long password', 'long passwird');
    await x.press('Encrypt & show', TOP);
    await says('The passwords do not match.');
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + 'ask2.png', { width: 360, height: 640 });
    await fill('long password', 'long password');
    await x.press('Encrypt & show', TOP);
    const locked = await shown();
    assert.match(locked, /^ncryptsec1/);
    assert.equal(await x.evaluate(`document.body.innerHTML.includes('${nsec}')`), false);
    const back = await x.evaluate(`new Promise((res) => { const w = new Worker('nip49-worker.js'); w.onmessage = (e) => res(NostrTools.nip19.nsecEncode(e.data.result)); w.postMessage({ id: 1, op: 'decrypt', args: ['${locked}', 'long password'] }); })`);
    assert.equal(back, nsec);
    await x.press('TXT', TOP);
    const text = await file('coaster-encrypted-key-' + npub.slice(0, 12) + '.txt');
    assert.ok(text.split('\n').includes(locked) && !text.includes(nsec) && !text.includes('long password'));
    await x.press('PDF', TOP);
    const sheet = await file('coaster-encrypted-key-' + npub.slice(0, 12) + '.pdf');
    assert.ok(locked.match(/.{1,54}/g).every((part) => sheet.includes('(' + part + ') Tj')) && !sheet.includes(nsec) && !sheet.includes('long password'));
    if (process.env.SHOTS) for (const f of fs.readdirSync(dir)) fs.copyFileSync(path.join(dir, f), process.env.SHOTS + f);
    if (process.env.SHOTS) { await sleep(3500); await x.screenshot(process.env.SHOTS + 'ncryptsec.png', { width: 360, height: 640 }); }
  });

  await t.test('a code to scan, and neither stays on screen', async () => {
    const later = (ms) => x.evaluate(`{ const now = Date.now.bind(Date); Date.now = () => now() + ${ms}; } 0`);
    const scan = await scanner(t, x);
    await open();
    await fill(PIN);
    await x.press('Show key', TOP);
    await shown();
    await says('Hiding in ');
    await x.press('Show QR code', TOP);
    await x.evaluate(`document.querySelector('${TOP} .qr-view').scrollIntoView({ block: 'center' })`);
    await sleep(300);
    assert.equal(await scan('qr'), nsec);
    assert.equal(await x.evaluate(`document.body.innerHTML.includes('${nsec}')`), false, 'the text stayed beside its code');
    // The code goes first, then the text, then the PIN is asked for again.
    await later(31000);
    await x.waitFor(`!document.querySelector('${TOP} .qr-view') && !!document.querySelector('${TOP} .secret-text')`);
    await later(31000);
    await x.waitFor(`!document.querySelector('${TOP} .secret-text') && !!document.querySelector('${TOP} form')`);
    assert.equal(await x.evaluate(`document.body.innerHTML.includes('${nsec}')`), false, 'the key is still in the page');
    await fill(PIN);
    await x.press('Show key', TOP);
    assert.equal(await shown(), nsec);
    await pick('ncryptsec');
    await fill('long password', 'long password');
    await x.press('Encrypt & show', TOP);
    await x.waitFor(`/^ncryptsec1/.test((document.querySelector('${TOP} .secret-text') || {}).textContent)`, 20000);
  });

  await t.test('where the browser asks for a place, a change of mind saves nothing', async () => {
    await x.waitFor(`!/Key file saved/.test(document.body.textContent)`, 10000); // the last download's message is gone
    const before = fs.readdirSync(dir).length;
    await x.evaluate(`window.showSaveFilePicker = async (o) => { window.__asked = o.suggestedName; throw new DOMException('', 'AbortError'); }`);
    await x.press('TXT', TOP);
    await x.waitFor('window.__asked');
    await sleep(500);
    assert.equal(fs.readdirSync(dir).length, before);
    assert.equal(await x.evaluate(`/Key file saved/.test(document.body.textContent)`), false);
    await x.evaluate(`window.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (b) => { window.__wrote = await b.text(); }, close: async () => {} }) })`);
    await x.press('TXT', TOP);
    assert.match(await x.waitFor('window.__wrote'), /ncryptsec1/);
    await x.evaluate(`window.showSaveFilePicker = async (o) => { window.__asked = JSON.stringify(o); throw new DOMException('', 'AbortError'); }`);
    await x.press('PDF', TOP);
    await x.waitFor(`window.__asked.includes('{"application/pdf":[".pdf"]}')`);
  });

  await t.test('switching back to nsec drops the passwords, even while they are being used', async () => {
    await pick('nsec');
    await shown();
    await pick('ncryptsec');
    await fill('long password', 'long password');
    await x.press('Encrypt & show', TOP);
    await pick('nsec');
    assert.equal(await shown(), nsec);
    await sleep(3000);
    assert.equal(await shown(), nsec, 'the encrypted key arrived under the wrong name');
    await pick('ncryptsec');
    assert.deepEqual(await x.evaluate(`[...document.querySelectorAll('${TOP} form input')].map((i) => i.value)`), ['', '']);
  });

  await t.test('a password form left open goes back to the PIN', async () => {
    await open();
    await fill(PIN);
    await x.press('Show key', TOP);
    await shown();
    await x.evaluate(`{ const real = window.setTimeout; window.setTimeout = (f, ms) => real(f, ms === 300000 ? 500 : ms); } 0`);
    await pick('ncryptsec');
    await x.waitFor(`!document.querySelector('${TOP} .choice') && document.querySelectorAll('${TOP} form input').length === 1`);
  });
  assert.deepEqual(x.errors, []);
});
