'use strict';
// Adding, settings, the wallet, approvals and the lock. See helpers/spacing.js.
const test = require('node:test');
const { spacing } = require('./helpers/spacing.js');
const { second } = require('./helpers/walks.js');

test('text has room: settings, wallet and approvals', { timeout: 90000 }, (t) => spacing(t, second));
