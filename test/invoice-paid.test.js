'use strict';
// When an invoice counts as paid. Some wallets hand out the preimage of an invoice they made
// before anyone has paid it, so for money coming in only the wallet's own word will do.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'payments.js'), 'utf8');
const { invReceived, invSettled } = vm.runInNewContext(
  src.match(/const invReceived = [^\n]+/)[0] + '\n' + src.match(/const invSettled = [^\n]+/)[0] + '\n({ invReceived, invSettled })');

test('a preimage alone is not money received', () => {
  assert.equal(invReceived({ type: 'incoming', preimage: 'ab', state: 'pending' }), false);
  assert.equal(invReceived({ preimage: 'ab' }), false);
  assert.equal(invReceived({ settled_at: 1 }), true);
  assert.equal(invReceived({ state: 'settled' }), true);
  assert.equal(invReceived(null), false);
});
test('for a payment out, it is', () => {
  assert.equal(invSettled({ preimage: 'ab' }), true);
  assert.equal(invSettled({ type: 'outgoing', preimage: 'ab' }), true);
  assert.equal(invSettled({ type: 'incoming', preimage: 'ab' }), false);
});
