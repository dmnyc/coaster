'use strict';
// The approval queue's own rules about time, and about which requests may share one card.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const listener = { addListener() {} };

function load() {
  let now = 1e12;
  const later = [];
  const ctx = {
    console, Promise, Map, Set, Math, Object, Array, JSON, URL, Number, String,
    Date: class extends Date { static now() { return now; } },
    setTimeout: (f, ms) => { later.push({ f, at: now + (ms || 0) }); return later.length; },
    clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    KS: { isLocked: () => false }, RELAX: { has: async () => false },
    SidecarBaseline: { isTracked: () => false },
    chrome: {
      runtime: { onConnect: listener, getURL: (u) => u, lastError: null, sendMessage: async () => {} },
      windows: { onRemoved: listener, getCurrent: (cb) => cb(null), get: (id, o, cb) => (cb || o)(null), create: (o, cb) => cb({ id: 1 }), remove: async () => {} },
      alarms: { create() {}, clear() {} },
      storage: { session: { get: (k, cb) => (cb ? cb({}) : Promise.resolve({})), set: (v, cb) => (cb ? cb() : Promise.resolve()) } },
    },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('seed-words.js'), ctx);
  vm.runInContext(read('signing-policy.js'), ctx);
  // The rest of the worker, as far as the queue calls it.
  vm.runInContext(`var sget = async () => ({}), sset = async () => {}, sgetSession = async () => ({}), ssetSession = async () => {};
    var DECRYPT_METHODS = new Set(); var isNip42AuthEvent = (e) => !!e && e.kind === 22242;`, ctx);
  vm.runInContext(read('queue.js') + '\nthis.q = { queue, openPrompt, settlePrompt, isBatchableEntry, memberViewOf, REQUEST_TTL };', ctx);
  return { ...ctx.q, now: () => now, pass: async (ms) => { now += ms; for (const j of later.splice(0)) { if (j.at <= now) j.f(); else later.push(j); } for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); } };
}
const PAY = { host: 'a.test', method: 'sendPayment', needApproval: true };

test('a yes after the deadline is a timeout, not a yes', async () => {
  for (const action of ['once', 'budget', 'relax', 'trust']) {
    const q = load();
    const answer = q.openPrompt({ ...PAY });
    const { id } = q.queue[0];
    const real = q.queue[0].deadline;
    q.queue[0].deadline = q.now() - 1;
    assert.ok(real > q.now());
    q.settlePrompt(id, action, {});
    const { action: said, reason } = await answer;
    assert.deepEqual([said, reason], ['reject', 'timeout'], action);
    assert.equal(q.queue.length, 0);
  }
});

test('a yes in time is a yes', async () => {
  const q = load();
  const answer = q.openPrompt({ ...PAY });
  await q.pass(q.REQUEST_TTL - 1000);
  q.settlePrompt(q.queue[0].id, 'once', {});
  assert.equal((await answer).action, 'once');
});

test('a card goes by itself when its time is up, without waiting for the alarm', async () => {
  const q = load();
  const answer = q.openPrompt({ ...PAY });
  await q.pass(q.REQUEST_TTL + 60);
  const { action, reason } = await answer;
  assert.deepEqual([action, reason], ['reject', 'timeout']);
});

test('time spent waiting behind another payment counts', () => {
  const q = load();
  q.openPrompt({ ...PAY }, undefined, q.now() - 100000);
  assert.equal(q.queue[0].deadline, q.now() + q.REQUEST_TTL - 100000);
});

test('only requests whose text says what they do share a card', () => {
  const q = load();
  const entry = (kind, content, tags = []) => ({ state: 'queued', method: 'signEvent', kind, data: { params: { kind, content, tags } } });
  assert.equal(q.isBatchableEntry(entry(1, 'hello')), true);
  assert.equal(q.isBatchableEntry(entry(7, '+')), true);
  for (const [kind, content] of [[27235, ''], [27235, 'x'], [24242, 'Upload'], [5, 'mistake'], [62, 'bye'], [1, ''], [1, '  '], [30023, '']]) {
    assert.equal(q.isBatchableEntry(entry(kind, content)), false, kind + ' ' + JSON.stringify(content));
  }
  assert.equal(q.memberViewOf(entry(1, 'hello', [['p', 'x']])).event.tags[0][1], 'x');
});

test('an alarm left by a worker that stopped is cleared by the next one', () => {
  const src = read('queue.js');
  const at = src.indexOf('function stopKeepaliveIfIdle(');
  const cleared = [];
  const ctx = vm.createContext({ liveEntries: () => [], payInFlight: 0, keepaliveOn: false, keepaliveTimer: null, clearInterval() {}, clearTimeout() {}, QUEUE_KEEPALIVE_ALARM: 'k', chrome: { alarms: { clear: (n) => cleared.push(n) } } });
  vm.runInContext(src.slice(at, src.indexOf('\n}', at) + 2) + '\nstopKeepaliveIfIdle();', ctx);
  assert.deepEqual(cleared, ['k']);
});
