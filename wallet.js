// The panel's own wallet: balance, history, receiving, and sending to an invoice or a
// Lightning address.
//
// It runs here rather than in the panel for two reasons. The connection string can spend money
// and never has to leave the worker, and a payment made in the panel takes its turn in the same
// queue as one a site asked for (withPayLock).

const PANEL_HOST = 'Coaster'; // what the activity log shows for the panel's own payments
const LNURL_TIMEOUT_MS = 10000;

async function walletFor(pubkey) {
  if (!(await KS.hasAccount(pubkey))) throw new Error('Unknown account');
  if (KS.isLocked()) throw new Error('Keystore is locked');
  const c = await walletClient(pubkey);
  if (!c) throw new Error('No wallet connected in Coaster');
  return c;
}

// Presence and address only. A record that cannot be decrypted is reported as such, so the
// panel can offer to connect again instead of failing.
async function walletMeta(pubkey) {
  let connection = null;
  let unreadable = false;
  try { connection = await KS.getNwc(pubkey); } catch (e) {
    if (e && e.code === 'NWC_UNREADABLE') unreadable = true; else throw e;
  }
  let lud16 = '';
  let relay = '';
  if (connection) {
    try {
      const q = new URLSearchParams(connection.split('?')[1] || '');
      const address = (q.get('lud16') || '').trim();
      if (parseLightningAddress(address)) lud16 = address;
      relay = new URL(q.get('relay')).host;
    } catch (_) {}
  }
  const last = connection ? (await sgetSession(BALANCE_KEY + pubkey))[BALANCE_KEY + pubkey] : undefined;
  return { has: !!connection, unreadable, lud16, relay, sats: last === undefined ? null : last, wakes: !!connection && NWC.wakesByPush(connection) };
}

// Check a connection by using it, before it replaces the one that works.
async function connectWallet(pubkey, raw, force) {
  if (!(await KS.hasAccount(pubkey))) throw new Error('Unknown account');
  if (KS.isLocked()) throw new Error('Keystore is locked');
  const connection = String(raw || '').trim();
  let probe;
  try {
    if (!/^nostr\+walletconnect:/i.test(connection)) throw new Error('scheme');
    probe = NWC.makeClient(connection);
    if (!/^[0-9a-f]{64}$/i.test(probe.walletPubkey) || !/^wss?:\/\//i.test(probe.relay)) throw new Error('shape');
  } catch (_) {
    if (probe) probe.close();
    throw codedError('bad-connection', 'That is not a wallet connection string');
  }
  if (isPrimalNwc(connection)) {
    probe.close();
    throw codedError('primal', 'Primal connections only work in Primal’s own apps');
  }
  try {
    if (!force) await probe.getBalance();
  } catch (e) {
    // A connection may be allowed to pay and not to show its balance: it answered, so it works.
    if (e && (e.relayDown || e.staleSocket || e.localSocketFailure)) throw codedError('no-relay', e.message);
    if (!(e && e.walletDenied)) throw codedError('no-answer', e.message);
  } finally {
    probe.close();
  }
  await KS.setNwc(pubkey, connection);
  closeWalletClient(pubkey);
  return walletMeta(pubkey);
}

// Primal hands out a well-formed connection that nothing but its own apps can use: asked
// anything, it never answers. As in Sidecar, a primal.net relay among others is not the sign.
function isPrimalNwc(connection) {
  const q = new URLSearchParams(connection.split('?')[1] || '');
  if (/@primal\.net$/i.test((q.get('lud16') || '').trim())) return true;
  const relays = q.getAll('relay').map((r) => r.trim()).filter(Boolean);
  return relays.length > 0 && relays.every((r) => {
    try { return /(^|\.)primal\.net$/i.test(new URL(r).hostname); } catch (_) { return false; }
  });
}

// ---- Rizful quick start ----
// Someone with no wallet makes a Rizful account, copies a one-time code, and the code is traded
// here for an ordinary connection. What comes back is a stranger's text on its way to being
// spent from, so it goes through connectWallet like a pasted one.
const RIZFUL_EXCHANGE_URL = 'https://rizful.com/nostr_onboarding_auth_token/post_for_secrets';
// A code works once. If the new wallet is slow to answer, the same code tried again must find
// the connection it already bought. Memory only, and dropped on lock.
let rizfulIssued = null;

async function rizfulExchange(pubkey, code) {
  let res;
  try {
    res = await fetch(RIZFUL_EXCHANGE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify({ secret_code: code, nostr_public_key: pubkey }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (_) { throw codedError('rizful-unreachable', 'Rizful did not answer'); }
  if (!res.ok) throw codedError(res.status >= 500 ? 'rizful-unreachable' : 'rizful-code', 'Rizful refused the code (' + res.status + ')');
  const data = await res.json().catch(() => null);
  let connection = data && typeof data.nwc_uri === 'string' ? data.nwc_uri.trim() : '';
  if (!/^nostr\+walletconnect:\/\/[^?]+\?/i.test(connection)) throw codedError('rizful-answer', 'Rizful did not return a wallet connection');
  // The address is shown under Receive from the connection itself, so it is kept in it.
  const address = typeof data.lightning_address === 'string' ? data.lightning_address.trim() : '';
  if (parseLightningAddress(address) && !new URLSearchParams(connection.split('?')[1]).get('lud16')) connection += '&lud16=' + encodeURIComponent(address);
  return connection;
}
async function connectRizful(pubkey, raw) {
  if (!(await KS.hasAccount(pubkey))) throw new Error('Unknown account');
  if (KS.isLocked()) throw new Error('Keystore is locked');
  const code = String(raw || '').trim();
  if (!code) throw codedError('rizful-code', 'No code');
  if (!rizfulIssued || rizfulIssued.code !== code || rizfulIssued.pubkey !== pubkey) {
    const connection = await rizfulExchange(pubkey, code);
    if (KS.isLocked()) throw new Error('Keystore is locked');
    rizfulIssued = { pubkey, code, connection };
  }
  const meta = await connectWallet(pubkey, rizfulIssued.connection, false);
  rizfulIssued = null;
  return meta;
}

function codedError(code, message) {
  const e = new Error(message);
  e.errorKey = code;
  return e;
}

async function walletBalance(pubkey) {
  const client = await walletFor(pubkey);
  const b = await client.getBalance();
  const sats = msatToSat(b && b.balance);
  // An answer from a wallet that has since been replaced is not this one's balance.
  if (walletClients.has(pubkey) && (await walletClients.get(pubkey)) === client) await ssetSession({ [BALANCE_KEY + pubkey]: sats });
  return { sats };
}

// ---- history ----
// What a payment was for, for people to read. Wallets put different things in the description:
// words, a Lightning address's own list of [type, text], or a zap's whole request (kind 9734),
// which some keep in `metadata` instead.
const HEX64 = /^[0-9a-f]{64}$/i;
function zapRequest(value) {
  let ev = value;
  if (typeof ev === 'string') {
    if (ev.trim().charAt(0) !== '{') return null;
    try { ev = JSON.parse(ev); } catch (_) { return null; }
  }
  return ev && typeof ev === 'object' && ev.kind === 9734 ? ev : null;
}
function zapOf(tx) {
  const m = tx.metadata || {};
  const ev = [tx.description, m, m.nostr, m.zap_request, m.zapRequest].map(zapRequest).find(Boolean);
  if (!ev) return null;
  const tag = (name, at = 1) => ((Array.isArray(ev.tags) ? ev.tags : []).find((x) => Array.isArray(x) && x[0] === name) || [])[at];
  // A name goes only on a request its sender really signed, and never on an anonymous one,
  // whose key was made up for the occasion.
  let good = false;
  try { good = self.NostrTools.verifyEvent(ev); } catch (_) {}
  const party = tx.type === 'incoming' ? (tag('anon') === undefined ? ev.pubkey : '') : tag('p');
  const note = tag('e');
  const relay = tag('e', 2); // where the sender says the note is
  return { party: good && HEX64.test(party || '') ? party.toLowerCase() : '', note: good && HEX64.test(note || '') ? note.toLowerCase() : '', relay: /^wss:\/\/[^\s]{1,200}$/i.test(relay || '') ? relay : '', text: typeof ev.content === 'string' ? ev.content : '' };
}
function memoOf(description) {
  if (typeof description !== 'string') return '';
  if (description.trim().charAt(0) === '[') {
    try {
      const plain = JSON.parse(description).find((x) => Array.isArray(x) && x[0] === 'text/plain');
      return plain ? String(plain[1] || '') : '';
    } catch (_) {}
  }
  // A zap request cut short by the wallet: no longer readable, and not something to show.
  if (/^\s*\{/.test(description) && /"kind"\s*:\s*9734\b/.test(description)) return '';
  return description;
}
async function walletHistory(pubkey) {
  const res = await (await walletFor(pubkey)).listTransactions({ limit: 20, unpaid: false });
  const list = res && Array.isArray(res.transactions) ? res.transactions : [];
  return list.filter((tx) => tx && typeof tx === 'object').map((tx) => {
    const zap = zapOf(tx);
    const fee = Number(tx.fees_paid);
    // Until an incoming payment has settled, its preimage could still be used to take it.
    const paid = tx.type !== 'incoming' || tx.settled_at || tx.state === 'settled';
    return {
      incoming: tx.type === 'incoming',
      sats: msatToSat(tx.amount),
      feeMsat: tx.type !== 'incoming' && tx.fees_paid != null && fee >= 0 ? fee : null,
      zap: zap ? { pubkey: zap.party, note: zap.note, relay: zap.relay } : null,
      memo: (zap ? zap.text : memoOf(tx.description)).trim().slice(0, 1000),
      hash: HEX64.test(tx.payment_hash || '') ? tx.payment_hash : bolt11PaymentHash(tx.invoice),
      preimage: paid && HEX64.test(tx.preimage || '') ? tx.preimage : '',
      invoice: /^ln[a-z0-9]{20,5000}$/i.test(tx.invoice || '') ? tx.invoice : '',
      at: Number(tx.settled_at || tx.created_at) || 0,
    };
  });
}

async function walletReceive(pubkey, amount, memo) {
  const sats = Math.floor(Number(amount));
  if (!(sats >= 1)) throw new Error('A positive amount is required to make an invoice');
  const res = await (await walletFor(pubkey)).makeInvoice(sats * 1000, String(memo || '').slice(0, 200));
  const invoice = res && (res.invoice || res.payment_request || res.bolt11);
  if (!invoice || invoiceSats(invoice) !== sats) throw new Error('Wallet returned no invoice');
  return { invoice, sats };
}

async function walletInvoicePaid(pubkey, invoice) {
  const hash = bolt11PaymentHash(invoice);
  try {
    return invReceived(await (await walletFor(pubkey)).lookupInvoice(hash ? { payment_hash: hash } : { invoice }));
  } catch (_) { return false; } // not yet, or it cannot say: the panel asks again
}

// ---- withdraw links (LNURL-withdraw) ----
// Sidecar's own steps, in lnurl-withdraw.js: read the link, ask the wallet for an invoice, and hand
// that to the service. The panel then asks walletInvoicePaid whether it was paid.
const WITHDRAW = self.SidecarLnurlWithdraw;
function withdrawError(e) {
  if (!e || !e.code || e.errorKey) return e;
  return Object.assign(codedError('withdraw-' + e.code, e.message), { errorParams: { domain: e.domain, reason: e.reason } });
}
// Only a wallet that lists what it does, and leaves this out, cannot.
async function walletCanReceive(pubkey) {
  const client = await walletFor(pubkey);
  try { return WITHDRAW.canMakeInvoice(WITHDRAW.parseMethods(((await client.getInfo()) || {}).methods)); } catch (_) { return true; }
}
async function withdrawRead(link) {
  try { return await WITHDRAW.fetchRequest(WITHDRAW.parseLink(link)); } catch (e) { throw withdrawError(e); }
}
// `previous` is an invoice the service already has. No other is made until the wallet says that one
// was not paid, or the service could pay twice. A refusal comes back as `failed`, with the invoice to
// pass in next time.
async function withdrawClaim({ pubkey, req, amountMsat, previous }) {
  const client = await walletFor(pubkey);
  if (previous) {
    let inv;
    try { inv = await client.lookupInvoice(previous.lookupArg); } catch (_) { throw codedError('withdraw-unconfirmed', 'The first attempt may have been paid'); }
    if (invReceived(inv)) return { state: 'settled', attempt: previous };
  }
  try { return await WITHDRAW.claim({ req, amountMsat, client }); } catch (e) {
    if (e && e.attempt) return { failed: withdrawError(e).errorKey, params: { domain: e.domain, reason: e.reason }, attempt: e.attempt };
    throw withdrawError(e);
  }
}

// ---- the backup on relays (NIP-78) ----
// The same record Sidecar keeps, so each restores the other's. NIP-44 only when writing: this
// string can spend, and falling back to weaker encryption is the wrong way to fail. Older
// NIP-04 copies are still read. The panel finds the relays: wallet-backup.js.
const WALLET_BACKUP_DTAG = 'sidecar:nwc-backup';
const WALLET_BACKUP_TAGS = [WALLET_BACKUP_DTAG, 'nwc-wallet-backup', 'zapcooking-nwc-backup'];

async function signOwn(pubkey, event) {
  const signed = await SIGNER.perform('signEvent', { event }, await KS.getPrivkey(pubkey), pubkey);
  await logActivity({ ts: Date.now(), host: PANEL_HOST, method: 'signEvent', kind: signed.kind, id: signed.id, pubkey });
  return signed;
}
// A relay keeps the newest record, so a new one has to be later than the one it replaces, even
// if that was written by a computer whose clock runs ahead.
const backupTime = (after) => Math.max(Math.floor(Date.now() / 1000), (Number(after) || 0) + 1);

async function walletBackupEvent(pubkey, after) {
  if (!(await KS.hasAccount(pubkey))) throw new Error('Unknown account');
  if (KS.isLocked()) throw new Error('Keystore is locked');
  const connection = await KS.getNwc(pubkey);
  if (!connection) throw new Error('No wallet connected in Coaster');
  const content = await SIGNER.perform('nip44.encrypt', { pubkey, plaintext: connection }, await KS.getPrivkey(pubkey), pubkey);
  return signOwn(pubkey, { kind: 30078, created_at: backupTime(after), tags: [['d', WALLET_BACKUP_DTAG], ['encryption', 'nip44']], content });
}
async function walletBackupDeletion(pubkey, after) {
  if (!(await KS.hasAccount(pubkey))) throw new Error('Unknown account');
  if (KS.isLocked()) throw new Error('Keystore is locked');
  const created_at = backupTime(after);
  return {
    empty: await signOwn(pubkey, { kind: 30078, created_at, tags: [['d', WALLET_BACKUP_DTAG]], content: '' }),
    request: await signOwn(pubkey, { kind: 5, created_at, tags: [['a', '30078:' + pubkey + ':' + WALLET_BACKUP_DTAG], ['k', '30078']], content: '' }),
  };
}

// The connection inside a backup, or ''. Only the account's own signed backup is opened, so this
// cannot be used to decrypt anything else.
async function openWalletBackup(pubkey, event) {
  if (!(await KS.hasAccount(pubkey))) throw new Error('Unknown account');
  if (KS.isLocked()) throw new Error('Keystore is locked');
  const tag = (name) => ((event && event.tags || []).find((x) => x[0] === name) || [])[1];
  if (!event || event.kind !== 30078 || event.pubkey !== pubkey || !WALLET_BACKUP_TAGS.includes(tag('d')) || !self.NostrTools.verifyEvent(event)) return '';
  try {
    const text = await SIGNER.perform(tag('encryption') === 'nip04' ? 'nip04.decrypt' : 'nip44.decrypt', { pubkey, ciphertext: event.content }, await KS.getPrivkey(pubkey), pubkey);
    return /^nostr\+walletconnect:/i.test(String(text).trim()) ? String(text).trim() : '';
  } catch (_) { return ''; }
}
async function walletBackupMatches(pubkey, event) {
  const saved = await openWalletBackup(pubkey, event);
  const connection = await KS.getNwc(pubkey);
  if (!saved || !connection) return 'unknown';
  return saved === connection.trim() ? 'current' : 'stale';
}
async function restoreWallet(pubkey, events) {
  for (const event of Array.isArray(events) ? events : []) {
    const connection = await openWalletBackup(pubkey, event);
    if (connection) return connectWallet(pubkey, connection, false);
  }
  throw codedError('backup-unreadable', 'The backup could not be read');
}

// ---- Lightning addresses ----
function parseLightningAddress(text) {
  const m = /^(?:lightning:)?([a-z0-9._+-]{1,64})@([a-z0-9.-]{1,253}\.[a-z]{2,63})$/i.exec(String(text || '').trim());
  return m ? { name: m[1].toLowerCase(), domain: m[2].toLowerCase() } : null;
}

// A fetch from here can reach the person's own network, so it only goes to public https hosts,
// checked again after any redirect.
function publicUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password &&
      !self.SidecarPrivateHost.isPrivateHostname(u.hostname) ? u : null;
  } catch (_) { return null; }
}
async function lnurlJson(raw, domain) {
  const url = publicUrl(raw);
  if (!url) throw codedError('address-bad', domain + ' answered with an address Coaster will not contact');
  let res;
  try {
    res = await fetch(url.href, { signal: AbortSignal.timeout(LNURL_TIMEOUT_MS), credentials: 'omit' });
  } catch (_) { throw codedError('address-unreachable', "Couldn't reach " + domain); }
  if (!publicUrl(res.url)) throw codedError('address-bad', domain + ' answered with an address Coaster will not contact');
  let body = null;
  if (res.ok) { try { body = await res.json(); } catch (_) {} }
  if (!body || typeof body !== 'object' || body.status === 'ERROR') {
    throw codedError('address-missing', domain + ' has no such Lightning address');
  }
  return body;
}

async function lightningAddressInvoice(address, sats, comment) {
  const at = parseLightningAddress(address);
  if (!at) throw codedError('address-bad', 'That is not a Lightning address');
  const meta = await lnurlJson('https://' + at.domain + '/.well-known/lnurlp/' + encodeURIComponent(at.name), at.domain);
  if (meta.tag !== 'payRequest' || !meta.callback) throw codedError('address-missing', at.domain + ' has no such Lightning address');
  const msat = sats * 1000;
  if (!(msat >= Number(meta.minSendable) && msat <= Number(meta.maxSendable))) {
    const e = codedError('address-limits', 'Amount outside what this address accepts');
    e.errorParams = { min: Math.ceil(Number(meta.minSendable) / 1000) || 0, max: Math.floor(Number(meta.maxSendable) / 1000) || 0 };
    throw e;
  }
  const callback = publicUrl(meta.callback);
  if (!callback) throw codedError('address-bad', at.domain + ' answered with an address Coaster will not contact');
  callback.searchParams.set('amount', String(msat));
  const allowed = Math.min(Number(meta.commentAllowed) || 0, 500);
  if (comment && allowed > 0) callback.searchParams.set('comment', String(comment).slice(0, allowed));
  const invoice = String((await lnurlJson(callback.href, at.domain)).pr || '').trim();
  // The server writes the invoice, so its amount is checked against what was typed.
  if (NWC.invoiceMsat(invoice) !== msat) throw codedError('address-amount', at.domain + ' asked for a different amount, so nothing was paid');
  return invoice;
}

// What the panel shows before the Pay button: read from the invoice itself, never from the form.
async function reviewPayment({ to, amount, comment }) {
  const text = String(to || '').trim().replace(/^lightning:/i, '');
  let invoice = text;
  let address = '';
  if (parseLightningAddress(text)) {
    const sats = Math.floor(Number(amount));
    if (!(sats >= 1)) throw codedError('amount-needed', 'Enter an amount in sats');
    if (sats > MAX_PAY_SATS) throw new Error(OVER_LIMIT_MESSAGE);
    address = text;
    invoice = await lightningAddressInvoice(text, sats, comment);
  }
  if (!/^ln(bc|tb)[0-9]/i.test(invoice)) throw codedError('not-payable', 'Not a BOLT11 Lightning invoice');
  const sats = invoiceSats(invoice);
  if (sats == null || sats < 1) throw codedError('no-amount', NO_AMOUNT_MESSAGE);
  if (sats > MAX_PAY_SATS) throw new Error(OVER_LIMIT_MESSAGE);
  const expires = invoiceExpiresAt(invoice);
  if (expires != null && expires * 1000 <= Date.now()) throw codedError('expired', 'This invoice has expired.');
  const settings = (await sget('sidecar_settings')).sidecar_settings;
  return { invoice, sats, address, expiresAt: expires, memo: address ? '' : bolt11Description(invoice), large: sats >= largeSendLimit(settings) };
}

// An invoice being paid from the panel right now. A second press, or a second panel, must not
// send it again.
const panelPaying = new Set();
const PANEL_WAIT_MS = 30000; // this, plus the longest a payment takes, is under ui.js's SEND_TIMEOUT_MS
async function payFromPanel(pubkey, raw) {
  const invoice = String(raw || '').trim().toLowerCase();
  if (panelPaying.has(invoice)) throw codedError('already-paying', 'This payment is already being sent');
  const { sats } = await reviewPayment({ to: invoice });
  await walletFor(pubkey);
  if (panelPaying.has(invoice)) throw codedError('already-paying', 'This payment is already being sent');
  panelPaying.add(invoice);
  const askedAt = Date.now();
  try {
    return await withPayInFlight(() => withPayLock(pubkey, async () => {
      // Behind a site's payment card for so long that the panel may give up before this is sent.
      // It would then go out by itself later, perhaps after a second try.
      if (Date.now() - askedAt > PANEL_WAIT_MS) throw codedError('waited', 'Coaster did not answer. Try again.');
      bumpAutoLock();
      const c = await walletFor(pubkey);
      const hash = bolt11PaymentHash(invoice);
      try {
        await payAndConfirm(c, {
          send: () => c.payInvoice(invoice),
          lookupArg: hash ? { payment_hash: hash } : { invoice },
          pubkey,
        });
      } catch (e) {
        // Only the wallet's own "no" proves the money stayed. Anything else is unknown, and
        // saying "failed" would invite paying twice.
        if (e && e.walletDenied) throw await explainRefusal(e, invoice, c);
        throw codedError('unknown-outcome', 'No answer from the wallet. Check its history before you try again.');
      }
      await logActivity({ ts: Date.now(), host: PANEL_HOST, method: 'webln.sendPayment', amountSats: sats, pubkey });
      return { sats };
    }));
  } finally {
    panelPaying.delete(invoice);
  }
}
