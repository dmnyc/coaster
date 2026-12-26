// Paying, from the wallet of the account a site is pinned to.
//
// Extracted from Sidecar's background.js, not rewritten. Coaster leaves out Auto Zaps, keysend,
// and paying invoices found on a page, so every payment here was asked for by window.webln.

// One live wallet client per account. NOT one in all, as in Sidecar: payments are serialized
// per account, so two accounts can be paying at once, and here the panel reads balances
// through the worker too. A single slot would close one account's connection, with a payment
// in the air on it, because another account's balance was asked for.
const walletClients = new Map(); // pubkey -> Promise<client | null>
function walletClient(pubkey) {
  if (walletClients.has(pubkey)) return walletClients.get(pubkey);
  const made = (async () => {
    const connection = await KS.getNwc(pubkey); // requires unlocked
    if (!connection) return null;
    // Controls for the "is it this relay, or is it the browser?" check when a wallet
    // request times out. Deliberately the user's OWN configured relays: they are already
    // contacted routinely, so probing them tells no new host anything.
    try { NWC.setControlRelays(Object.keys(await getConfiguredRelays())); } catch (_) {}
    const client = NWC.makeClient(connection);
    listenToWallet(pubkey, client);
    return client;
  })();
  walletClients.set(pubkey, made);
  // Neither a failure nor "no wallet" is worth remembering.
  const forget = () => { if (walletClients.get(pubkey) === made) walletClients.delete(pubkey); };
  made.then((c) => { if (!c) forget(); }, forget);
  return made;
}
// Many wallets say when a payment has come or gone. For as long as this connection is open, pass
// that on to the panel. A relay that kept old notices repeats them on connecting: those are not news.
function listenToWallet(pubkey, client) {
  const since = Math.floor(Date.now() / 1000) - 60;
  const heard = new Set();
  client.subscribeNotifications((payload) => {
    const type = payload && payload.notification_type;
    if (type !== 'payment_received' && type !== 'payment_sent') return;
    const n = payload.notification || {};
    if (KS.isLocked() || (Number(n.settled_at) || since) < since) return;
    const id = n.payment_hash ? type + n.payment_hash : '';
    if (heard.has(id)) return; // said again after the connection dropped
    if (id) heard.add(id);
    tellPanelPayment('walletNotice', { pubkey, received: type === 'payment_received', sats: msatToSat(n.amount) });
  });
}
// Close one account's connection, or every one when no account is named.
function closeWalletClient(pubkey) {
  for (const [pk, made] of [...walletClients]) {
    if (pubkey && pk !== pubkey) continue;
    walletClients.delete(pk);
    made.then((c) => { if (c) c.close(); }).catch(() => {});
  }
  forgetBalance(pubkey);
}

// The last balance each wallet gave, so the panel has a number to show while it asks again. In
// memory only, and gone with the connection: on lock, or when the wallet is changed or removed.
const BALANCE_KEY = 'coaster_balance:';
async function forgetBalance(pubkey) {
  const keys = pubkey ? [BALANCE_KEY + pubkey]
    : Object.keys(await chrome.storage.session.get(null)).filter((k) => k.startsWith(BALANCE_KEY));
  await chrome.storage.session.remove(keys);
}

const msatToSat = (m) => Math.floor((m || 0) / 1000);

// Parse the sat amount out of a BOLT11 invoice's human-readable part, without a
// full decoder. Returns null for amountless invoices (caller must then prompt).
function invoiceSats(bolt11) {
  if (!bolt11) return null;
  // The amount is everything between the network and the LAST '1', which separates the
  // prefix from the data (bech32 data never contains a '1'). Reading digits from the start
  // without that anchor took the separator as a digit and the data's first letter (almost
  // always 'p', the timestamp) as the unit: a 1 BTC invoice, "lnbc11p…", read as 11
  // pico-bitcoin, 0 sats, and an invoice with no amount, "lnbc1p…", read as 0 rather than
  // unknown. Same reading as msatsFromBolt11 in sidepanel.js.
  const s = String(bolt11).replace(/^lightning:/i, '').trim().toLowerCase();
  const sep = s.lastIndexOf('1');
  if (sep < 1) return null;
  const m = /^ln(?:bc|tb|bcrt)(\d+)([munp]?)$/.exec(s.slice(0, sep));
  if (!m) return null; // no digits: an invoice with no amount, or not an invoice
  const digits = m[1];
  const mult = m[2];
  // BOLT11 amount is in BTC * multiplier; convert to sats (1 BTC = 1e8 sats).
  const FACTOR = { m: 1e5, u: 1e2, n: 1e-1, p: 1e-4, '': 1e8 };
  return Math.round(Number(digits) * FACTOR[mult]);
}

// ---- WebLN read consent ----
// Balance, node info, and invoice creation used to run with NO consent moment
// whenever the keystore was unlocked: the old gate only checked unlock, so any
// page — including one never approved at any tier — could silently read the
// wallet balance, and the first call bound the host to the account, so no prompt
// could ever appear later either. Reads now ask once per (host, account) and the
// approval is remembered for the rest of the session. Session storage (not a
// Map, not local): survives SW eviction, dies with the browser, and lockKeystore
// clears it — an unlock is not consent to spend the whole session's reads.
// Trusted sites stay silent, matching how the tier treats every other method.
const WEBLN_READ_GRANT_KEY = 'sidecar_webln_read_grants';
async function hasWeblnReadGrant(host, pubkey) {
  const m = (await sgetSession(WEBLN_READ_GRANT_KEY))[WEBLN_READ_GRANT_KEY] || {};
  return !!m[host + '|' + pubkey];
}
async function grantWeblnRead(host, pubkey) {
  const m = (await sgetSession(WEBLN_READ_GRANT_KEY))[WEBLN_READ_GRANT_KEY] || {};
  m[host + '|' + pubkey] = 1;
  await ssetSession({ [WEBLN_READ_GRANT_KEY]: m });
}
async function revokeWeblnRead(host, pubkey) {
  const m = (await sgetSession(WEBLN_READ_GRANT_KEY))[WEBLN_READ_GRANT_KEY] || {};
  for (const k of Object.keys(m)) if (pubkey ? k === host + '|' + pubkey : k.startsWith(host + '|')) delete m[k];
  await ssetSession({ [WEBLN_READ_GRANT_KEY]: m });
}
function hiddenTabIdFrom(origin) {
  return origin && origin.inView === false && origin.tabId != null ? origin.tabId : null;
}
async function weblnReadGate(host, method, pubkey, originWindowId, origin) {
  if ((await PERMS.getLevel(pubkey, host)) === 'trusted') return;
  if (await hasWeblnReadGrant(host, pubkey)) return;
  const st = await KS.getState();
  const acct = st.accounts.find((a) => a.pubkey === pubkey);
  const decision = await openPrompt({
    scope: 'webln',
    host,
    hiddenTabId: hiddenTabIdFrom(origin),
    method: 'webln.' + method,
    npub: self.NostrTools.nip19.npubEncode(pubkey),
    accountName: (acct && acct.name) || '',
    accountPicture: (acct && acct.picture) || '',
    needUnlock: KS.isLocked(),
    needApproval: true,
  }, originWindowId);
  if (decision.action === 'reject') throw rejectionError(decision);
  if (decision.action === 'trust') await PERMS.setLevel(pubkey, host, 'trusted');
  if (KS.isLocked()) throw new Error('Keystore is locked');
  await grantWeblnRead(host, pubkey);
}

async function handleWeblnRpc(method, params, host, sendResponse, originWindowId, origin) {
  try {
    if (!host) throw new Error('Missing host');
    await KS.ensureLoaded();
    if (!(await KS.isInitialized())) throw new Error('Coaster has no accounts set up yet');
    const pubkey = await resolveSiteAccount(host);
    if (!pubkey) throw new Error('No active Coaster account');

    // A site blocked for signing is blocked for payments too.
    if ((await PERMS.getLevel(pubkey, host)) === 'blocked') throw new Error('This site is blocked in Coaster');

    if (await isInvoicesDisabled(host)) {
      if (method === 'isEnabled') {
        sendResponse({ ok: true, result: { enabled: false } });
        return;
      }
      throw new Error('Invoices are disabled for this site in Coaster');
    }

    const hasWallet = await KS.hasNwc(pubkey);

    // isEnabled reports whether this host already has an active WebLN budget or
    // session read grant, without disclosing wallet presence to ungranted pages.
    // Pages that explicitly call webln.enable() still set their in-page enabled
    // flag in nostr-provider.js when enable() succeeds.
    if (method === 'isEnabled') {
      let enabled = false;
      if (hasWallet) {
        const budget = await BUDGETS.getBudget(pubkey, host);
        enabled = (await hasWeblnReadGrant(host, pubkey)) || !!(budget && budget.budgetSats > 0);
      }
      sendResponse({ ok: true, result: { enabled } });
      return;
    }
    if (!hasWallet) throw new Error('No wallet connected in Coaster');
    if (method === 'enable') {
      sendResponse({ ok: true, result: { enabled: true } });
      return;
    }

    let result;
    if (method === 'getInfo') {
      await weblnReadGate(host, method, pubkey, originWindowId, origin);
      const c = await walletClient(pubkey);
      const info = (await c.getInfo()) || {};
      // What Coaster implements, whatever the connection is scoped to: clients read this list to
      // decide which buttons to show.
      const methods = ['getInfo', 'makeInvoice', 'sendPayment', 'getBalance'];
      result = {
        node: { alias: info.alias || 'Coaster wallet', pubkey: info.pubkey || '', color: info.color || '' },
        methods,
        supports: ['lightning'],
      };
    } else if (method === 'getBalance') {
      await weblnReadGate(host, method, pubkey, originWindowId, origin);
      const c = await walletClient(pubkey);
      const b = await c.getBalance();
      result = { balance: msatToSat(b && b.balance), currency: 'sats' };
    } else if (method === 'makeInvoice') {
      await weblnReadGate(host, method, pubkey, originWindowId, origin);
      const c = await walletClient(pubkey);
      const sats = parseInt(params && params.amount, 10);
      if (!sats || sats < 1) throw new Error('A positive amount is required to make an invoice');
      const res = await c.makeInvoice(sats * 1000, (params && params.memo) || '');
      const invoice = res && (res.invoice || res.payment_request || res.bolt11);
      if (!invoice) throw new Error('Wallet returned no invoice');
      result = { paymentRequest: invoice };
    } else if (method === 'sendPayment') {
      result = await weblnSendPayment(params, host, pubkey, originWindowId, origin);
    } else {
      throw new Error('Coaster does not support webln.' + method);
    }

    // Answer the page FIRST, then do bookkeeping. setSiteAccount is a storage read
    // plus a write, and it used to sit between a completed payment and the reply —
    // so if MV3 recycled the worker in that gap the sats had already moved, the
    // Activity log already had it, and the page's webln.sendPayment promise was left
    // hanging forever. That's issue #138: a stuck Bitcoin Connect modal on a payment
    // that demonstrably succeeded (valid preimage, balance decremented).
    sendResponse({ ok: true, result });
    // Fire-and-forget: the binding is useful but must never be able to cost the page
    // its answer. A failure here is invisible and self-heals on the next request.
    // Not for a payment, which does its own pairing: only it knows what was picked on the card.
    if (method !== 'sendPayment') pairSiteIfUnpaired(host, pubkey).catch(() => {});
  } catch (e) {
    sendResponse({ ok: false, error: e.message });
  }
}

const MAX_PAY_SATS = NWC.MAX_PAY_SATS;

const toHex = (bytes) => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');

// What the page is told when it asks for a payment Coaster won't make: more than it pays, or
// an invoice that states no amount, which Coaster has no way to agree to. English, as every
// error a page reads is: apps match on them.
const OVER_LIMIT_MESSAGE = "Coaster can't pay more than 99,999,999 sats at once";
const NO_AMOUNT_MESSAGE = "Coaster can't pay an invoice with no amount";
// The card that says so, where a payment card would have opened. Not awaited: the page has
// its answer already, and the card only tells the person why nothing was paid. It carries no
// amount and no account, and its one button, Close, settles nothing but itself.
// `reason`: 'over-limit' or 'no-amount', which picks the sentence the card shows.
function refusePayment(host, method, originWindowId, reason, origin) {
  openPrompt({
    scope: 'webln',
    host,
    hiddenTabId: hiddenTabIdFrom(origin),
    method,
    refused: reason || 'over-limit',
    maxSats: MAX_PAY_SATS,
    needUnlock: false,
    needApproval: true,
  }, originWindowId)
    .catch(() => {});
}

async function weblnSendPayment(params, host, pubkey, originWindowId, origin) {
  const invoice = (params && (params.paymentRequest || params.invoice)) || '';
  return payInvoiceCore(invoice, host, pubkey, params && params.memo, originWindowId, { origin });
}

// Minimal BOLT11 tagged-field reader — bech32, no deps.
const BECH32_CHARS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
// Read one BOLT11 tagged field as raw bytes; null when absent or malformed.
function bolt11Field(invoice, wantTag) {
  try {
    const s = String(invoice).toLowerCase();
    const sep = s.lastIndexOf('1');
    if (sep < 1) return null;
    const words = [];
    for (const c of s.slice(sep + 1)) {
      const v = BECH32_CHARS.indexOf(c);
      if (v < 0) return null;
      words.push(v);
    }
    const body = words.slice(0, words.length - 6); // drop checksum
    const end = body.length - 104; // signature occupies the final 104 words
    let i = 7; // skip the 35-bit timestamp
    while (i + 3 <= end) {
      const tag = body[i];
      const len = body[i + 1] * 32 + body[i + 2];
      const start = i + 3;
      if (start + len > end) break;
      if (tag === wantTag) {
        let acc = 0, bits = 0;
        const bytes = [];
        for (let k = start; k < start + len; k++) {
          acc = (acc << 5) | body[k];
          bits += 5;
          if (bits >= 8) { bits -= 8; bytes.push((acc >> bits) & 0xff); }
        }
        return new Uint8Array(bytes);
      }
      i = start + len;
    }
  } catch (_) {}
  return null;
}
// The 'p' field — the one identifier that lets us ask a wallet, after the fact,
// whether an invoice was actually paid.
function bolt11PaymentHash(invoice) {
  const b = bolt11Field(invoice, 1); // 'p'
  if (!b || b.length !== 32) return '';
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
// The 'd' field — short UTF-8 description of what the invoice is for.
function bolt11Description(invoice) {
  const b = bolt11Field(invoice, 13); // 'd'
  if (!b || !b.length) return '';
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(b).replace(/\0+$/, '').trim();
  } catch (_) {
    return '';
  }
}
// The 'h' field — 32-byte SHA-256 description_hash (used by LNURL-pay and NIP-57 zaps,
// where the real description is committed to rather than carried in the invoice).
function bolt11HasDescriptionHash(invoice) {
  const b = bolt11Field(invoice, 23); // 'h'
  return !!(b && b.length === 32);
}
// The 'n' field — explicit 33-byte compressed payee node public key, when present.
function bolt11Payee(invoice) {
  const b = bolt11Field(invoice, 19); // 'n'
  if (!b || b.length !== 33) return '';
  if (b[0] !== 2 && b[0] !== 3) return '';
  return toHex(b);
}

// A SINGLE PAYMENT THIS LARGE ALWAYS SHOWS THE CARD. A budget is an allowance for small
// payments made without asking; no budget covers one of these, whatever it has left, and
// the card then takes two presses (approval-card.js). The
// card is told the limit (largeSendSats), so there is one number.
const LARGE_SEND_SATS = 5000;
function largeSendLimit(settings) {
  const n = Math.floor(Number(settings && settings.largeSendSats));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_PAY_SATS) : LARGE_SEND_SATS;
}

// Payments run one at a time per account. Without this, simultaneous webln.sendPayment calls
// could each pass the budget check before any of them recorded a debit.
const payLocks = new Map(); // pubkey -> tail of the serialized payment chain
function withPayLock(pubkey, fn) {
  const prev = payLocks.get(pubkey) || Promise.resolve();
  const run = prev.then(fn, fn); // run whether or not the previous payment threw
  payLocks.set(pubkey, run.then(() => {}, () => {})); // keep the chain alive; swallow on the tail
  return run;
}

// Ask the wallet whether an invoice actually settled. Called ONLY to resolve a
// pay_invoice whose outcome we couldn't hear — never to decide whether to pay.
// lookup_invoice is read-only, so this can't double-spend.
//
// A payment can still be in flight when we first ask (a slow route is the very
// reason the response was missed), so poll briefly rather than taking one "not yet"
// as a no. An explicit 'failed' is authoritative and stops early.
const naptime = (ms) => new Promise((r) => setTimeout(r, ms));
// Money in needs the wallet to say so: some give the preimage of an invoice they made before
// anyone has paid it. For money out, holding the preimage is itself the proof.
const invReceived = (inv) => !!(inv && (inv.settled_at || inv.state === 'settled'));
const invSettled = (inv) => invReceived(inv) || !!(inv && inv.preimage && inv.type !== 'incoming');
const invFailed = (inv) => !!(inv && (inv.state === 'failed' || inv.state === 'expired'));

// The unix second a BOLT11 invoice stops being payable: its 35-bit timestamp plus its expiry tag
// ('x', default one hour), or null when it cannot be read. Local, so an expired invoice can be
// named as expired without asking the wallet anything.
function invoiceExpiresAt(invoice) {
  try {
    const s = String(invoice).toLowerCase();
    const sep = s.lastIndexOf('1');
    if (sep < 1) return null;
    const words = [];
    for (const c of s.slice(sep + 1)) {
      const v = BECH32_CHARS.indexOf(c);
      if (v < 0) return null;
      words.push(v);
    }
    const body = words.slice(0, words.length - 6); // drop the checksum
    const end = body.length - 104; // the signature occupies the final 104 words
    if (end < 7) return null;
    let timestamp = 0;
    for (let i = 0; i < 7; i++) timestamp = timestamp * 32 + body[i];
    let expiry = 3600;
    let i = 7;
    while (i + 3 <= end) {
      const tag = body[i];
      const len = body[i + 1] * 32 + body[i + 2];
      const start = i + 3;
      if (start + len > end) break;
      if (tag === 6) { // 'x'
        let n = 0;
        for (let k = start; k < start + len; k++) n = n * 32 + body[k];
        expiry = n;
      }
      i = start + len;
    }
    return timestamp + expiry;
  } catch (_) {
    return null;
  }
}

// A wallet's "no" is often written for its own logs. For an already-paid invoice one answers
// "The transaction requested was not found.", which tells the person nothing true about their
// invoice. When the wallet refused, work out the real reason where that can be done safely:
// an expired invoice is read off the invoice itself, an already-paid one is confirmed with a
// read-only lookup, and anything else keeps the wallet's own words. A refusal still means the
// money stayed put; this only changes what is said about it, and a failed lookup changes nothing.
const REFUSAL_LOOKUP_MS = 5000;
async function explainRefusal(err, invoice, client, nowMs) {
  if (!err || !err.walletDenied) return err;
  const refusal = (message) => {
    const e = new Error(message);
    e.walletDenied = true;
    e.walletMessage = err.message;
    return e;
  };
  const expiresAt = invoiceExpiresAt(invoice);
  if (expiresAt != null && (nowMs == null ? Date.now() : nowMs) / 1000 >= expiresAt) {
    return refusal('This invoice has expired.');
  }
  const notFound = err.code === 'NOT_FOUND' || /not (be )?found/i.test(err.message || '');
  if (!notFound) return err;
  const hash = bolt11PaymentHash(invoice);
  let timer;
  try {
    const inv = await Promise.race([
      client.lookupInvoice(hash ? { payment_hash: hash } : { invoice }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('lookup timed out')), REFUSAL_LOOKUP_MS); }),
    ]);
    if (invSettled(inv)) return refusal('This invoice has already been paid.');
    if (inv && inv.state === 'expired') return refusal('This invoice has expired.');
  } catch (_) {
    // The wallet could not say. Fall through to the cautious wording below.
  } finally {
    clearTimeout(timer);
  }
  return refusal('The invoice may already be paid or no longer valid.');
}

// When to stop trusting silence. Most zaps settle in a few seconds; past that the
// ephemeral response is more likely lost than late, and the wallet's own record is
// both faster and more truthful than waiting out the 30s NWC timeout.
const LOOKUP_START_MS = 8000;
// NIP-47 defines a RATE_LIMITED error ("sending commands too fast"), so poll at a
// pace that answers quickly without giving the wallet a reason to start refusing.
const LOOKUP_EVERY_MS = 5000;
// How long to keep asking after pay_invoice has given up. A payment that outran the
// NWC timeout is usually a slow route still completing, so it's worth a bounded wait
// rather than immediately reporting a failure we haven't verified.
const CONFIRM_GRACE_MS = 12000;

// Pay, and watch the wallet's own ledger at the same time.
//
// pay_invoice alone is a single point of failure: the kind:23195 reply is ephemeral,
// so if it goes missing the request just sits there until the 30s timeout, and the
// page waits the whole time for an answer that already exists. Polling lookup_invoice
// in parallel from 8s means the usual outcome is "we found out at ~8s" rather than
// "we gave up at 30s" — and what we report is what the wallet actually did.
//
// One watcher serves both jobs: racing the payment, and confirming an indeterminate
// failure afterwards. Running a second poller for the latter would just double the
// traffic to the wallet relay. lookup_invoice is read-only, so watching a payment
// alongside it can never cause a second one.
// `send` is the wallet call and `lookupArg` what identifies the payment to lookup_invoice
// afterwards.
async function payAndConfirm(c, { send, lookupArg, pubkey }) {
  const arg = lookupArg;
  let stop = false;
  let deadline = Infinity; // tightened once the payment call gives up

  const paying = send().then(
    (res) => ({ kind: 'paid', res }),
    (err) => ({ kind: 'error', err })
  );

  const watching = (async () => {
    await naptime(LOOKUP_START_MS);
    let attempt = 0;
    while (!stop && Date.now() < deadline) {
      try {
        attempt++;
        const inv = await c.lookupInvoice(arg);
        if (invSettled(inv)) return { kind: 'paid', res: inv };
        if (invFailed(inv)) return { kind: 'error', err: new Error('The payment failed') };
      } catch (e) {
        // Early on the wallet may not know this invoice yet ("not found"), and the
        // lookup can fail on the same connection that lost the reply. Keep watching.
      }
      await naptime(LOOKUP_EVERY_MS);
    }
    return { kind: 'unknown' };
  })();

  try {
    const first = await Promise.race([paying, watching]);
    if (first.kind === 'paid') return first.res;
    // The wallet gave a definitive no. Nothing moved, so don't go looking.
    if (first.kind === 'error' && first.err && first.err.walletDenied) throw first.err;
    // Indeterminate. Let the watcher already in flight run on a little longer.
    deadline = Date.now() + CONFIRM_GRACE_MS;
    const second = await watching;
    if (second.kind === 'paid') {
      return second.res;
    }
    // The one outcome worth finding in a log later: we are about to tell the page a
    // payment failed without the wallet ever having confirmed it either way.
    // Drop the cached client so the NEXT attempt builds a fresh socket.
    //
    // This is the actual fix for the reported failure. The client is cached with
    // no health check, and the only invalidations were lock and a changed connection — so
    // a dead socket was reused forever and every retry burned the full 30s timeout.
    // Recovery only happened by accident, when the service worker was evicted and
    // cleared the module-level cache; that's why "it worked after I waited".
    //
    // Safe here: we've already exhausted pay_invoice AND the lookup_invoice grace
    // window, so nothing is in flight on this client. Only reached on an
    // indeterminate outcome — a walletDenied answer returns above and keeps the
    // working connection, since the wallet plainly reached us.
    closeWalletClient(pubkey);
    throw first.err || (second.kind === 'error' ? second.err : new Error('Payment status unknown'));
  } finally {
    stop = true;
  }
}

// Shared payment core: budget-gate (prompt if needed), pay via NWC, decrement
// budget, log, and notify the panel. Assumes the caller resolved `pubkey` and
// checked the account/site is usable. Serialized per account (see withPayLock).
// Hold the worker up for the whole payment, approval prompt included. Shared by every
// spend path so the keepalive/heartbeat pairing exists once rather than once per caller.
function withPayInFlight(fn) {
  payInFlight++;
  ensureKeepalive();
  startPayHeartbeat();
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      payInFlight--;
      if (payInFlight === 0) stopPayHeartbeat();
      stopKeepaliveIfIdle();
    });
}

// Run post-payment bookkeeping OFF the caller's path, but not where the worker can sleep
// through it. These writes used to be awaited between a settled payment and the page
// hearing about it, so a recycled worker left the sats gone and the page's promise hanging
// (#138). They still must not be droppable — a lost budget debit lets the next payment
// through on a stale count — hence the payInFlight bracket rather than a bare call.
function settleTail(work) {
  payInFlight++;
  work()
    .catch(() => {})
    .then(() => {
      payInFlight--;
      if (payInFlight === 0) stopPayHeartbeat();
      stopKeepaliveIfIdle();
    });
}

// The account the person picked on the payment card to pay from instead, or '' when they
// did not pick one. Only an account the card OFFERED counts: the decision is a plain object
// from an extension page, and a value naming any other account (or none) must pay as the
// site's own, never as something it was not given a chance to approve.
function payFromChoice(decision, offered) {
  const want = decision && decision.payFromPubkey;
  if (typeof want !== 'string' || !/^[0-9a-f]{64}$/.test(want)) return '';
  return Array.isArray(offered) && offered.some((a) => a && a.pubkey === want) ? want : '';
}

function payInvoiceCore(invoiceRaw, host, pubkey, memo, originWindowId, opts) {
  const askedAt = Date.now(); // before the wait for any payment ahead of this one
  return withPayInFlight(() =>
    withPayLock(pubkey, () => payInvoiceLocked(invoiceRaw, host, pubkey, memo, originWindowId, { ...opts, askedAt }))
  );
}
async function payInvoiceLocked(invoiceRaw, host, pubkey, memo, originWindowId, opts) {
  const origin = opts && opts.origin;
  const askedAt = (opts && opts.askedAt) || Date.now();
  // Too long in line: the page is about to give up, or has, and may ask again.
  if (Date.now() - askedAt > REQUEST_TTL - 10000) throw rejectionError({ reason: 'timeout' });
  if (await isInvoicesDisabled(host)) throw new Error('Invoices are disabled for this site in Coaster');
  const invoice = String(invoiceRaw || '').replace(/^lightning:/i, '').trim();
  if (!invoice) throw new Error('No invoice provided');
  if (!/^ln(bc|tb)[0-9]/i.test(invoice)) throw new Error('Not a BOLT11 Lightning invoice');
  const sats = invoiceSats(invoice);
  // Over the most Coaster pays: no payment card and no Pay button, a card saying so, and the
  // page told no. Before the budgets, which could never cover it anyway.
  if (sats != null && sats > MAX_PAY_SATS) {
    refusePayment(host, 'sendPayment', originWindowId, 'over-limit', origin);
    throw new Error(OVER_LIMIT_MESSAGE);
  }
  // NO AMOUNT, NO PAYMENT. The wallet would be the one to choose what leaves it, and there is
  // no figure on any card to agree to. The same refusal, saying why.
  if (sats == null) {
    refusePayment(host, 'sendPayment', originWindowId, 'no-amount', origin);
    throw new Error(NO_AMOUNT_MESSAGE);
  }

  // Pay without a prompt when unlocked and either the site's budget covers a known
  // amount (without a conflicting recent zap request).
  const invoiceDesc = bolt11Description(invoice);
  const hasDescriptionHash = bolt11HasDescriptionHash(invoice);
  const payee = bolt11Payee(invoice);
  const displayMemo = String(memo || '').trim() || invoiceDesc;

  const settings = (await sget('sidecar_settings')).sidecar_settings || {};
  const largeSendSats = largeSendLimit(settings);
  const unlocked = !KS.isLocked() && sats != null;

  // Who the zap just signed for this amount names. The card says “To” only when the invoice
  // carries a NIP-57 description_hash ('h' tag). Some wallets (ZEUS Pay) issue zap invoices
  // without one, so the person is still shown, as who the zap is for and not as who is paid.
  const zapInfo = sats != null
    ? await ZAPREQ.labelFor(host, pubkey, sats, invoice).catch(() => null)
    : null;
  const zapRecipient = (zapInfo && zapInfo.recipient) || '';

  // Guard site budgets against inflated zap swaps: if the user just signed a
  // kind:9734 zap request on this (host, pubkey) for a DIFFERENT amount within
  // ~30s (and no pending zap matches `sats`), refuse silent site-budget auto-pay
  // so the user sees the payment card with a clear mismatch warning.
  const zapAmountMismatch = sats != null && ZAPREQ && typeof ZAPREQ.hasRecentMismatch === 'function'
    ? await ZAPREQ.hasRecentMismatch(host, pubkey, sats).catch(() => false)
    : false;

  const budgetOk = unlocked && sats < largeSendSats && (await BUDGETS.covers(pubkey, host, sats));
  // Reserve from the site's budget INSIDE withPayLock BEFORE sending (audit W1),
  // so concurrent sendPayment calls see the reduced balance
  // immediately. Never silently spend a site budget on a mismatched zap swap.
  // Refunded only on a pre-send error or wallet-proven refusal.
  let budgetReserved = budgetOk && !zapAmountMismatch && (await BUDGETS.reserve(pubkey, host, sats));

  // Set when the person picks another account on the card. `pubkey` is rebound to it below, so
  // the wallet call, the budget, the activity log and the binding all follow the account that
  // actually pays. bindPayer is the separate, unticked-by-default choice to keep it.
  let switchedPayer = false;
  let bindPayer = false;
  if (!budgetReserved) {
    const st = await KS.getState();
    const acct = st.accounts.find((a) => a.pubkey === pubkey);
    // The other accounts that could pay this: only those with a wallet connected, because a
    // card that offered an account which then failed with "no wallet" would be worse than none.
    const payFromOptions = [];
    for (const a of st.accounts) {
      if (a.pubkey === pubkey) continue;
      let hasWallet = false;
      try { hasWallet = await KS.hasNwc(a.pubkey); } catch (_) {}
      if (hasWallet) {
        payFromOptions.push({
          pubkey: a.pubkey,
          npub: self.NostrTools.nip19.npubEncode(a.pubkey),
          name: a.name || '',
          picture: a.picture || '',
        });
      }
    }
    let zapRecipientNpub = '';
    if (zapRecipient) {
      try { zapRecipientNpub = self.NostrTools.nip19.npubEncode(zapRecipient); } catch (_) {}
    }
    const decision = await openPrompt({
      scope: 'webln',
      host,
      hiddenTabId: hiddenTabIdFrom(origin),
      method: 'sendPayment',
      npub: self.NostrTools.nip19.npubEncode(pubkey),
      accountName: (acct && acct.name) || '',
      accountPicture: (acct && acct.picture) || '',
      payerPubkey: pubkey,
      payFromOptions,
      amountSats: sats, // null for amountless invoices
      largeSendSats,
      memo: displayMemo,
      hasDescriptionHash,
      payee,
      zapRecipient,
      zapRecipientNpub,
      zapNamedByInvoice: hasDescriptionHash,
      zapAmountMismatch,
      invoice: invoice.length > 8192 ? invoice.slice(0, 8192) : invoice,
      needUnlock: KS.isLocked(),
      needApproval: true,
    }, originWindowId, askedAt);
    if (decision.action === 'disable_invoices') {
      await setInvoicesDisabled(host, true);
      throw new Error('Invoices are disabled for this site in Coaster');
    }
    if (decision.action === 'reject' && decision.reason !== 'timeout' && opts && opts.onRefused) opts.onRefused();
    if (decision.action === 'reject') throw decision.reason === 'timeout' ? rejectionError(decision) : new Error('You rejected this payment');
    if (KS.isLocked()) throw new Error('Keystore is locked');
    // Paying from another account. Chosen on Coaster's own card, so a page cannot ask for it,
    // and only from the accounts the card offered. Every later line, the budget below
    // included, then belongs to the account that pays.
    const payFrom = payFromChoice(decision, payFromOptions);
    if (payFrom) {
      const prevBound = await getSiteAccount(host);
      switchedPayer = true;
      bindPayer = decision.bindPayer === true;
      pubkey = payFrom;
      // Ticking "all further payments" is a choice made on the card, so it stands whether or not
      // this payment then succeeds: an invoice that turns out to be paid already says nothing
      // about which account the person wants for the site. Signing binds only after success
      // because that binding is implicit; this one is not.
      if (bindPayer) {
        await setSiteAccount(host, pubkey);
        if (prevBound && prevBound !== pubkey) { await RELAX.revokeForHost(host); syncRelaxBadge(); }
      }
    }
    // 'budget' → remember an allowance for this site before paying, and reserve this
    // payment inside withPayLock so concurrent follow-ups see the reduced remainder.
    if (decision.action === 'budget' && decision.budgetSats) {
      await BUDGETS.setBudget(pubkey, host, {
        budgetSats: decision.budgetSats,
        perPaymentSats: decision.perPaymentSats || 0,
      });
      budgetReserved = await BUDGETS.reserve(pubkey, host, sats);
    }
  }

  let c;
  try {
    c = await walletClient(pubkey);
  } catch (e) {
    if (budgetReserved) await BUDGETS.refund(pubkey, host, sats);
    throw e;
  }
  if (!c) {
    if (budgetReserved) await BUDGETS.refund(pubkey, host, sats);
    throw new Error('No wallet connected in Coaster');
  }
  // The money is authorized and the wallet is real: the flight is genuinely going
  // out, so the panel's payment bar picks it up here rather than at settle (#495).
  //   tellPanelPayment('paymentStarted', { sats, host, zap: !!zapRecipient });
  // Never report a payment as failed on the strength of not having heard back.
  // Publishing the NIP-47 request is what commits the money; hearing the reply is a
  // separate thing that can fail on its own (a slow route outrunning the 30s timeout,
  // a relay blip losing the ephemeral kind:23195, an undecryptable response). Each of
  // those used to surface to the page as an error while the sats were gone, or hang
  // it for the full 180s — issue #138. The wallet is the only authority on what
  // actually happened, so payAndConfirm asks it rather than inferring from silence.
  if (opts && opts.onSending) opts.onSending(); // for a card on the page (page-pay.js)
  const hash = bolt11PaymentHash(invoice);
  let res;
  try {
    res = await payAndConfirm(c, {
      send: () => c.payInvoice(invoice),
      lookupArg: hash ? { payment_hash: hash } : { invoice },
      pubkey,
    });
  } catch (e) {
    // Refund reservations ONLY on wallet-proven refusal:
    // timeouts and dropped replies are indeterminate, so keeping the debit prevents
    // spending past the cap when a payment may still have settled.
    if (e && e.walletDenied) {
      if (budgetReserved) await BUDGETS.refund(pubkey, host, sats);
    }
    // The bar shows the same explained reason the page gets, not the wallet's bare error.
    const refusal = await explainRefusal(e, invoice, c);
    tellPanelPayment('paymentSettled', { ok: false, sats, error: refusal && refusal.message });
    throw refusal;
  }
  const preimage = res && (res.preimage || res.payment_preimage);

  // ---- the money has moved; from here nothing may delay the caller ----
  // Everything below is bookkeeping. It used to be awaited one item at a time
  // BEFORE returning, which meant several storage round-trips sat between a
  // settled payment and the page hearing about it. If MV3 recycled the worker in
  // that window the sats were gone, the balance was right, the Activity log had the
  // entry — and the page's promise never resolved. See issue #138: a Bitcoin
  // Connect modal stuck on "waiting" for a payment with a valid preimage.
  //
  // These still run, and still run in order where order matters (budget accounting
  // must not be dropped or the spend under-counts). They just no longer stand
  // between the payment and the reply.
  // Counted as still in flight until the bookkeeping lands. Without this the
  // heartbeat stopped the moment the payment resolved — while these writes were
  // still pending — so a worker recycled in that gap would drop the budget debit.
  // That is a spending limit: dropping it lets the next payment through on a stale count. The reply is not delayed by this; only
  // the worker's eligibility to sleep is.
  settleTail(async () => {
    // A budget reservation was already debited inside withPayLock
    // before the payment was sent. Only decrement here for manually approved
    // payments that did not reserve up front (e.g. above perPaymentSats/largeSendSats).
    if (sats != null && !budgetReserved) await BUDGETS.consume(pubkey, host, sats);
    // A pick made on the card was dealt with when it was approved: a one-time pick leaves the
    // site paired with the account it had, and "all further payments" paired it then. Only a
    // payment the card did not change binds here, as it always did.
    if (!switchedPayer && !(opts && opts.bind === false)) await pairSiteIfUnpaired(host, pubkey);
  });
  logActivity({ ts: Date.now(), host, method: 'webln.sendPayment', amountSats: sats, pubkey });
  // Tell an open side panel to refresh its balance/history, and retire the payment
  // bar's flight (#495).
  chrome.runtime.sendMessage({ type: 'COASTER_EVENT', event: 'walletChanged' }).catch(() => {});
  tellPanelPayment('paymentSettled', { ok: true, sats });
  lightPages(host).catch(() => {}); // not awaited: it must not hold up the reply
  return { preimage: preimage || '', sats };
}

// ---- panel payment bar (#495) ----
// The panel shows ONE pending-payment bar for every payment path. Panel-side payments
// (Send form, zaps) feed it directly; these broadcasts are the website paths' feed, so
// a payment started from a page rides the bar for its whole flight instead of surfacing
// only at the settled walletChanged refresh. Best-effort: no panel, no problem.
// The lights of a payment, over the tabs of the site that asked for it and no others (page-lights.js).
// Whether they are on is settled here, so that no page's script is told a setting.
async function lightPages(host) {
  const { zapEffects, appearance } = (await sget('sidecar_settings')).sidecar_settings || {};
  if (!host || zapEffects === false || appearance === 'blackout') return; // Blackout has none
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id == null || self.SidecarPrivateHost.siteKey(tab.url || '') !== host) continue;
    chrome.tabs.sendMessage(tab.id, { type: 'COASTER_EVENT', event: 'lights' }, () => void chrome.runtime.lastError);
  }
}

function tellPanelPayment(event, fields) {
  try { chrome.runtime.sendMessage({ type: 'COASTER_EVENT', event, ...fields }).catch(() => {}); } catch (_) {}
}
