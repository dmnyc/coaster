'use strict';
// The panel used by hand from a fresh install: PIN, accounts, backups, erasing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startWithSites, sleep, PIN, SK } = require('./helpers/sites.js');

test('first run to erased', { timeout: 60000 }, async (t) => {
  let x;
  try { x = await startWithSites({ bare: true }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'coaster-dl-'));
  t.after(() => { x.close(); fs.rmSync(downloads, { recursive: true, force: true }); });
  await x.browser('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  await x.front();
  const TOP = '#sheets .sheet:last-child';
  const fill = (scope, ...values) => x.evaluate(`(() => { const f = [...document.querySelectorAll('${scope} input:not([type=file], [type=radio])')].filter((i) => i.offsetParent); ${JSON.stringify(values)}.forEach((v, i) => { f[i].value = v; f[i].dispatchEvent(new Event('input')); }); })()`);
  const row = (label) => x.evaluate(`[...document.querySelectorAll('.row-link, .choices button, .stack button')].filter((b) => b.offsetParent && (b.querySelector('.who-name') || b).textContent.startsWith(${JSON.stringify(label)})).pop().click()`);
  const says = (text) => x.waitFor(`document.body.innerText.includes(${JSON.stringify(text)})`);
  const state = () => x.ok({ type: 'COASTER_GET_STATE' });

  await t.test('choosing a PIN', async () => {
    // What the screen asks for is what the keystore takes: one short of it is refused here.
    await fill('.setup', '1234567', '1234567');
    await x.press('Continue', '.setup');
    await says('Use at least 8 characters.');
    await fill('.setup', PIN, 'different');
    await x.press('Continue', '.setup');
    await says('They do not match.');
    await fill('.setup', PIN, PIN);
    await x.press('Continue', '.setup');
    await says('Add your first account');
  });

  let drink;
  await t.test('a new account leads to its backup', async () => {
    await row('Create a new account');
    await x.press('Create', TOP);
    await says('Whoever has this key has the account');
    await fill(TOP, PIN);
    await x.press('Show key', TOP);
    const shown = await x.waitFor(`document.querySelector('.secret-text') && document.querySelector('.secret-text').textContent`);
    assert.match(shown, /^nsec1/);
    await x.press('Done', TOP);
    assert.equal(await x.evaluate(`document.body.innerHTML.includes('nsec1')`), false, 'the key is still in the page');
    const [made] = (await state()).accounts;
    drink = await x.evaluate(`cocktailName('${made.pubkey}')`);
    assert.equal(made.name, drink);
  });

  let locked;
  await t.test('an encrypted key imports with its password, and not without', async () => {
    locked = await x.evaluate(`new Promise((res) => { const w = new Worker('nip49-worker.js'); w.onmessage = (e) => res(e.data.result); w.postMessage({ id: 1, op: 'encrypt', args: [Uint8Array.from('${SK.cal}'.match(/../g), (h) => parseInt(h, 16)), 'long password'] }); })`);
    await x.press('Add account', '#view');
    await row('Import a key');
    await fill(TOP, locked);
    await fill(TOP, locked, 'wrong');
    await x.press('Continue', TOP);
    await says('Incorrect password');
    await fill(TOP, locked, 'long password');
    await x.press('Continue', TOP);
    await x.press('Add this account', TOP);
    await x.waitFor(`!document.querySelector('.sheet')`);
    assert.ok((await state()).accounts.some((a) => a.pubkey === x.cal));
  });

  await t.test('importing the same key again is caught', async () => {
    await x.press('Add account', '#view');
    await row('Import a key');
    await fill(TOP, SK.cal);
    await x.press('Continue', TOP);
    await says('This account is already here.');
    await x.evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))');
    await x.evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))');
    assert.equal(await x.evaluate(`document.querySelectorAll('.sheet').length`), 0);
  });

  await t.test('a private key pasted into a plain field is stopped', async () => {
    await x.evaluate(`document.querySelector('.icon-btn[title="Settings"]').click()`);
    await row('Relays');
    await x.waitFor(`!!document.querySelector('${TOP} input[type=text]')`);
    const stopped = await x.evaluate(`(() => { const d = new DataTransfer(); d.setData('text', 'nsec1' + 'q'.repeat(58)); return !document.querySelector('${TOP} input[type=text]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
    assert.equal(stopped, true);
    await x.evaluate('CoasterUI.closeSheets()');
  });

  let vault;
  await t.test('a vault leaves as a file', async () => {
    await x.evaluate(`document.querySelector('.icon-btn[title="Settings"]').click()`);
    await row('Export a vault');
    await fill(TOP, PIN);
    await x.press('Continue', TOP);
    await says('Password for the file');
    await fill(TOP, 'vault password', 'vault password');
    await x.press('Export', TOP);
    await says('Your vault has 2 accounts.');
    for (let i = 0; i < 40 && !vault; i++) { await sleep(100); const f = fs.readdirSync(downloads).find((n) => n.endsWith('.json')); if (f) vault = fs.readFileSync(path.join(downloads, f), 'utf8'); }
    assert.equal(JSON.parse(vault).version, 1);
    assert.equal(/nsec|npub/.test(vault), false);
    await x.press('Done', TOP);
  });

  await t.test('erasing needs the word, then starts over', async () => {
    await row('Erase everything');
    await fill(TOP, 'yes');
    await x.press('Erase everything', TOP);
    assert.equal((await state()).initialized, true);
    await fill(TOP, 'erase');
    await x.press('Erase everything', TOP);
    await sleep(800);
    await x.waitFor(`!!document.querySelector('.setup .mark')`);
    assert.equal((await state()).initialized, false);
  });

  await t.test('and the vault brings everything back', async () => {
    await fill('.setup', '12345678', '12345678');
    await x.press('Continue', '.setup');
    await says('Add your first account');
    // Laid out as in Sidecar: Help, Settings and Lock at the top, the logo at the foot, and rows that
    // reach both edges, so a highlight does not stop at the words.
    assert.deepEqual(await x.evaluate(`[...document.querySelectorAll('.top .icon-btn')].map((b) => b.title)`), ['Help', 'Settings', 'Lock']);
    assert.equal(await x.evaluate(`document.querySelector('.top .mark') === null && !!document.querySelector('#view > .lockup:last-child')`), true);
    assert.equal(await x.evaluate(`[...document.querySelectorAll('.row-link')].every((r) => { const b = r.getBoundingClientRect(), v = document.querySelector('#view').getBoundingClientRect(); return b.left === v.left && b.right === v.left + document.querySelector('#view').clientWidth; })`), true);
    await row('Restore a vault');
    const pick = (text) => x.evaluate(`(() => { const d = new DataTransfer(); d.items.add(new File([${JSON.stringify(text)}], 'v.json')); const f = document.querySelector('${TOP} input[type=file]'); f.files = d.files; f.dispatchEvent(new Event('change')); })()`);
    const shot = async (name) => { if (process.env.SHOTS) { await sleep(400); await x.screenshot(process.env.SHOTS + name + '.png', { width: 360, height: 640 }); } };
    await shot('restore-1');
    // A file that is not a vault is turned away before a password is asked for.
    await pick('{"hello":1}');
    await says('That is not a vault file.');
    await shot('restore-wrong');
    assert.equal(await x.evaluate(`!!document.querySelector('${TOP} input[type=password]')`), false);
    await pick(vault);
    await x.waitFor(`document.activeElement.matches('${TOP} input[type=password]')`);
    await shot('restore-2');
    // Another one can be chosen, or dropped on the box.
    await x.evaluate(`document.querySelector('${TOP} [title="Choose another file"]').click()`);
    await x.waitFor(`document.activeElement.matches('.drop input')`);
    await x.evaluate(`(() => { const d = new DataTransfer(); d.items.add(new File([${JSON.stringify(vault)}], 'v.json')); document.querySelector('.drop').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); })()`);
    await x.waitFor(`!!document.querySelector('${TOP} input[type=password]')`);
    await fill(TOP, 'not it at all');
    await x.press('Restore', TOP);
    await says('Incorrect password, or a damaged file.');
    await fill(TOP, 'vault password');
    await x.press('Restore', TOP);
    await says('2 accounts restored');
    await shot('restore-3');
    const { accounts } = await state();
    assert.equal(accounts[0].name, drink);
    assert.equal(accounts[1].pubkey, x.cal);
  });
  assert.deepEqual(x.errors, []);
});
