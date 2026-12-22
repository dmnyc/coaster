'use strict';
// An account's page: the name, the npub's code with the account's picture inside it, the npub.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startWithSites, startRelay, sleep } = require('./helpers/sites.js');
const { png } = require('./helpers/png.js');
const { scanner } = require('./helpers/scan.js');
const { _internals } = require('./helpers/real-extension.js');

test('the account page', { timeout: 60000 }, async (t) => {
  const pictures = await startRelay({ tls: _internals.localCert(), http: (q, r) => { r.writeHead(200, { 'content-type': 'image/png' }); r.end(png()); } });
  t.after(() => pictures.close());
  let x;
  try { x = await startWithSites({ hosts: `MAP pics.test 127.0.0.1:${pictures.port}` }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.reload();
  await x.front();
  await x.size();
  const scan = await scanner(t, x);
  const npub = await x.evaluate(`NostrTools.nip19.npubEncode('${x.me}')`);
  const open = async () => {
    await x.evaluate('CoasterUI.closeSheets()');
    await x.evaluate(`document.querySelector('.item .item-actions .icon-btn').click()`);
    await x.waitFor(`!!document.querySelector('.sheet .qr-face')`);
  };
  const reads = async (name) => {
    assert.equal(await scan(name), npub, name);
    await x.evaluate(`document.documentElement.dataset.mode = 'blackout'`);
    assert.equal(await scan(name + '-blackout'), npub, name + ', in Blackout');
    await x.evaluate(`delete document.documentElement.dataset.mode`);
  };

  await open();
  await x.waitFor(`document.querySelector('.qr-face .avatar .mark').complete`);
  await reads('mark');

  await x.ok({ type: 'COASTER_SET_PROFILE', pubkey: x.me, name: 'A name somebody made as long as names are allowed to be here', picture: 'https://pics.test/me.png' });
  await x.reload();
  await x.size();
  await scanner(t, x); // the reader again, for the reloaded page
  await open();
  await x.waitFor(`!!document.querySelector('.qr-face .avatar img')`, 10000);
  await sleep(400);
  await reads('picture');
  const [name, code, face, row, rows, wide] = await x.evaluate(`[...['.account-name', '.qr-face .qr', '.qr-face .avatar', '.npub-row', '.rows'].map((q) => { const r = document.querySelector('.sheet ' + q).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }; }), document.querySelector('.sheet-body').scrollWidth]`);
  assert.ok(name.bottom < code.top && code.bottom < row.top && row.bottom <= rows.top, JSON.stringify([name, code, row, rows]));
  assert.ok(Math.abs(face.x - code.x) < 0.6 && Math.abs(face.y - code.y) < 0.6, 'the picture is not in the middle');
  assert.ok(wide <= 360);
  assert.deepEqual(x.errors, []);
});
