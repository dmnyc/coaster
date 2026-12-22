'use strict';
// A shared file edited here would drift from Sidecar without anyone deciding to.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('every file shared with Sidecar is exactly the one recorded', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'core.mjs'), 'check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
