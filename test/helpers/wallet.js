'use strict';
// A pretend Nostr Wallet Connect wallet, answering on the test relay, and invoices for it.
// `behave` decides what a payment does, so a test can make one slow, refused or silent.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const ctx = vm.createContext({ crypto: globalThis.crypto, TextEncoder, TextDecoder, setTimeout, clearTimeout, console, URL, queueMicrotask });
ctx.self = ctx; ctx.window = ctx; ctx.globalThis = ctx;
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'nostr-tools.js'), 'utf8'), ctx);
vm.runInContext(`
  const bytes = (hex) => Uint8Array.from(hex.match(/../g).map((h) => parseInt(h, 16)));
  this.pub = (sk) => NostrTools.getPublicKey(bytes(sk));
  this.open = (sk, from, c) => NostrTools.nip04.decrypt(sk, from, c);
  this.reply = (sk, to, id, text) => JSON.stringify(NostrTools.finalizeEvent({ kind: 23195, created_at: Math.floor(Date.now() / 1000), tags: [['p', to], ['e', id]], content: NostrTools.nip04.encrypt(sk, to, text) }, bytes(sk)));
`, ctx);

const CHARS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function words(buf) {
  let acc = 0; let bits = 0; const out = [];
  for (const b of buf) { acc = (acc << 8) | b; bits += 8; while (bits >= 5) { out.push((acc >> (bits - 5)) & 31); bits -= 5; } acc &= (1 << bits) - 1; }
  if (bits) out.push((acc << (5 - bits)) & 31);
  return out;
}
const tagged = (type, buf) => { const w = words(buf); return [type, w.length >> 5, w.length & 31, ...w]; };
// Shaped like BOLT11 as far as Coaster reads it. The signature and checksum are zeros.
function invoice(sats, memo = 'test') {
  const now = Math.floor(Date.now() / 1000);
  const time = Array.from({ length: 7 }, (_, i) => Math.floor(now / 32 ** (6 - i)) % 32);
  const data = [...time, ...tagged(1, crypto.randomBytes(32)), ...tagged(13, Buffer.from(memo)), ...new Array(104 + 6).fill(0)];
  return 'lnbc' + sats * 10 + 'n1' + data.map((w) => CHARS[w]).join('');
}

function pretendWallet(sk, { balance = 50000, behave = async () => ({}) } = {}) {
  const pubkey = ctx.pub(sk);
  const paid = [];
  const w = {
    pubkey, paid, behave, balance, busy: 0, mostAtOnce: 0, asked: 0, silent: false,
    connection: (relayUrl, clientSk) => `nostr+walletconnect://${pubkey}?relay=${encodeURIComponent(relayUrl)}&secret=${clientSk}`,
    // For startRelay's onEvent.
    async onEvent(ev, { push }) {
      if (ev.kind !== 23194 || !ev.tags.some((t) => t[0] === 'p' && t[1] === pubkey)) return;
      const { method, params } = JSON.parse(await ctx.open(sk, ev.pubkey, ev.content));
      let result = null; let error = null;
      if (method === 'get_balance') w.asked++;
      if (method === 'get_balance' && w.silent) return;
      if (method === 'get_balance') result = { balance: w.balance * 1000 };
      else if (method === 'list_transactions') result = { transactions: w.history || paid.map((p) => ({ type: 'outgoing', amount: 1000, description: 'x', settled_at: 1 })) };
      else if (method === 'lookup_invoice') result = { settled_at: w.settled ? 1 : null };
      else if (method === 'make_invoice') result = { invoice: invoice(params.amount / 1000, params.description) };
      else if (method === 'pay_invoice') {
        paid.push(params.invoice);
        w.mostAtOnce = Math.max(w.mostAtOnce, ++w.busy);
        const r = await w.behave(params.invoice);
        w.busy--;
        if (r === 'silent') return;
        if (r.error) error = r.error; else result = { preimage: '00'.repeat(32) };
      } else error = { code: 'NOT_IMPLEMENTED', message: method };
      push(JSON.parse(await ctx.reply(sk, ev.pubkey, ev.id, JSON.stringify({ result_type: method, result, error }))));
    },
  };
  return w;
}
module.exports = { pretendWallet, invoice };
