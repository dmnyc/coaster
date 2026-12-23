'use strict';
// What counts as a recovery phrase, and what an ordinary note must not set off.
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../seed-phrase.js');
require('../sealed-summary.js');
require('../signing-policy.js');
const { has } = globalThis.SidecarSeedPhrase;
const TWELVE = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const words = TWELVE.split(' ');

test('a phrase is found however an app keeps it', () => {
  for (const text of [
    TWELVE, '  ' + TWELVE.toUpperCase() + '\n', TWELVE + ' ' + TWELVE, words.join('\n'), words.join(', '),
    words.map((w, i) => `${i + 1}. ${w}`).join('\n'),
    JSON.stringify({ mnemonic: TWELVE, version: 1 }), JSON.stringify({ words }), JSON.stringify({ seed: words.join('\n') }), JSON.stringify(words, null, 2),
    'My wallet: ' + TWELVE + ' (keep it safe)',
  ]) assert.equal(has(text), true, text);
});

test('ordinary text is not one', () => {
  for (const text of [
    '', words.slice(0, 11).join(' '), 'word '.repeat(5),
    'Good morning. That is the whole note, and there is not much more to say about it than that today.',
    'this morning we will walk around the lake then visit the old market before lunch and maybe catch a movie when it gets dark',
    JSON.stringify([['t', 'music'], ['t', 'art'], ['t', 'food'], ['t', 'travel'], ['t', 'garden'], ['t', 'coffee'], ['t', 'winter'], ['t', 'ocean'], ['t', 'piano'], ['t', 'movie'], ['t', 'soccer'], ['t', 'dog']]),
    JSON.stringify({ theme: 'dark', relay: 'wss://a.example', music: true, video: false }),
    'aa'.repeat(5000),
  ]) assert.equal(has(text), false, text.slice(0, 80));
});

test('both checks name it, and neither repeats it', () => {
  const summary = globalThis.SidecarSealedSummary;
  const policy = globalThis.SidecarSigningPolicy;
  for (const text of [TWELVE, JSON.stringify({ mnemonic: TWELVE })]) {
    for (const found of [summary.describe(text), summary.findEmbeddedSecret(text), policy.findEmbeddedSecret(text)]) assert.deepEqual(found, { kind: 'seed' });
  }
  const me = 'aa'.repeat(32);
  assert.deepEqual(policy.checkSuspiciousSignEvent({ kind: 1, content: 'oops ' + TWELVE, tags: [] }, { activePubkey: me }), { type: 'secret-leak', secretKind: 'seed', kind: 1 });
  // An app's own backup, encrypted to the account, is what it is supposed to look like.
  assert.equal(policy.checkSuspiciousSignEvent({ kind: 30078, content: 'ciphertext', tags: [['d', 'spark-wallet-backup']] }, { sealedPlaintext: TWELVE, sealedToSelf: true, activePubkey: me }), null);
});

test('a long text is checked quickly', () => {
  const t = Date.now();
  has('some plain words here '.repeat(50000));
  assert.ok(Date.now() - t < 1000);
});
