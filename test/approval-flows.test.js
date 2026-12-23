'use strict';
// docs/approval-flows.md says what both Sidecar and Coaster do. This file and that one are the
// same in both repositories. Here the document's tables are held against the app's own rules, so
// neither can change alone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const doc = read('docs/approval-flows.md');

// The rules themselves, running.
const box = { console, setTimeout, clearTimeout, URL, TextEncoder, TextDecoder };
box.self = box.globalThis = box;
box.chrome = { storage: { local: {}, session: {} }, alarms: {}, runtime: {} };
vm.createContext(box);
const manifest = JSON.parse(read('manifest.json')).background.scripts;
for (const f of ['seed-words.js', 'signing-policy.js', 'relax-grants.js', 'kind-grants.js']) {
  if (manifest.includes(f)) vm.runInContext(read(f), box, { filename: f });
}
const POLICY = box.SidecarSigningPolicy;

const section = (title) => {
  const at = doc.search(new RegExp('^#+ ' + title + '$', 'm'));
  assert.ok(at >= 0, 'no section called ' + title);
  return doc.slice(at).split('\n').slice(1).join('\n').split(/^#+ /m)[0];
};
const rows = (text) => text.split('\n').filter((l) => l.startsWith('| ')).slice(1)
  .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));

test('the high-risk kinds are the ones no window, standing approval or group covers', () => {
  const said = rows(section('High-risk kinds')).flatMap(([kinds]) => kinds.split(',').map((k) => {
    const [from, to = from] = k.trim().split('-').map(Number);
    return [from, to];
  }));
  assert.ok(said.length >= 9);
  for (let kind = 0; kind <= 40000; kind++) {
    const risky = said.some(([from, to]) => kind >= from && kind <= to);
    assert.equal(box.SidecarRelax.neverRelaxes(kind), risky, 'the 30 minutes, kind ' + kind);
    assert.equal(!box.SidecarKindGrants.isGrantableKind(kind), risky, 'Always sign, kind ' + kind);
    assert.equal(!POLICY.isBatchableKind(kind), risky, 'a group, kind ' + kind);
  }
});

test('what a trusted site is asked about', () => {
  const asks = (more) => POLICY.evaluateAutoAllow({ status: 'allow', hostAuthorized: true, ...more }).needApproval;
  assert.equal(asks({}), false);
  for (const why of ['destructive', 'suspicious', 'alwaysAsk', 'sharedIdentity']) assert.equal(asks({ [why]: true }), true, why);
  // An earlier answer skips none of them either.
  const answered = { coalesced: true, decryptCoalesced: true, relaxActive: true, kindGrantHas: true };
  for (const why of ['destructive', 'suspicious', 'alwaysAsk']) assert.equal(asks({ ...answered, [why]: true }), true, why);
});

test('without trust, only an earlier answer or a relay login goes without a card', () => {
  const asks = (more) => POLICY.evaluateAutoAllow({ status: 'ask', hostAuthorized: true, ...more }).needApproval;
  assert.equal(asks({}), true);
  for (const why of ['coalesced', 'decryptCoalesced', 'pubkeyCoalesced', 'relaxActive', 'kindGrantHas', 'isRelayAuth']) assert.equal(asks({ [why]: true }), false, why);
  assert.equal(asks({ isRelayAuth: true, hostAuthorized: false }), true, 'a relay login where nobody signed in');
  assert.equal(asks({ kindGrantHas: true, sharedIdentity: true }), true, 'Always sign does not settle who is posting');
});

test('the numbers', () => {
  const worker = read(fs.existsSync(path.join(ROOT, 'rpc.js')) ? 'rpc.js' : 'background.js');
  const constant = (name) => {
    const m = worker.match(new RegExp('^const ' + name + ' = (\\d+);', 'm'));
    assert.ok(m, 'no ' + name);
    return Number(m[1]);
  };
  const actual = {
    'Signatures of one kind before Always sign is offered': String(constant('APPROVE_NUDGE_AFTER')),
    'Window after allowing the public key': constant('PUBKEY_WINDOW_MS') / 1000 + ' seconds',
    'Window after allowing a read': constant('DECRYPT_WINDOW_MS') / 1000 + ' seconds',
    'Window after signing app data': constant('COALESCE_WINDOW_MS') / 1000 + ' seconds',
    'Longest timed signing': box.SidecarRelax.MAX_MS / 60000 + ' minutes',
    'Deletions a trusted site may sign in an hour': String(POLICY.DELETE_LIMIT),
  };
  assert.equal(POLICY.DELETE_WINDOW_MS, 3600000);
  assert.deepEqual(Object.fromEntries(rows(section('Numbers'))), actual);
});
