'use strict';
// The tabs, a site, an account and its key. See helpers/spacing.js.
const test = require('node:test');
const { spacing } = require('./helpers/spacing.js');
const { first } = require('./helpers/walks.js');

test('text has room: tabs, sites and keys', { timeout: 90000 }, (t) => spacing(t, first));
