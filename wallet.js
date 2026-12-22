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
  return { has: !!connection, unreadable, lud16, relay };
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
  try {
    if (!force) await probe.getBalance();
  } catch (e) {
    // A connection may be allowed to pay and not to show its balance: it answered, so it works.
    if (!(e && e.walletDenied)) throw codedError('no-answer', e.message);
  } finally {
    probe.close();
  }
  await KS.setNwc(pubkey, connection);
  closeWalletClient(pubkey);
  return walletMeta(pubkey);
}

function codedError(code, message) {
  const e = new Error(message);
  e.errorKey = code;
  return e;
}

async function walletBalance(pubkey) {
  const b = await (await walletFor(pubkey)).getBalance();
  return { sats: msatToSat(b && b.balance) };
}

async function walletHistory(pubkey) {
  const res = await (await walletFor(pubkey)).listTransactions({ limit: 20, unpaid: false });
  const list = res && Array.isArray(res.transactions) ? res.transactions : [];
  return list.map((tx) => ({
    incoming: tx.type === 'incoming',
    sats: msatToSat(tx.amount),
    fee: msatToSat(tx.fees_paid),
    memo: typeof tx.description === 'string' ? tx.description.slice(0, 200) : '',
    at: Number(tx.settled_at || tx.created_at) || 0,
  }));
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
    return invSettled(await (await walletFor(pubkey)).lookupInvoice(hash ? { payment_hash: hash } : { invoice }));
  } catch (_) { return false; } // not yet, or it cannot say: the panel asks again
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
  return { invoice, sats, address, memo: address ? '' : bolt11Description(invoice), large: sats >= largeSendLimit(settings) };
}

// An invoice being paid from the panel right now. A second press, or a second panel, must not
// send it again.
const panelPaying = new Set();
async function payFromPanel(pubkey, raw) {
  const invoice = String(raw || '').trim().toLowerCase();
  if (panelPaying.has(invoice)) throw codedError('already-paying', 'This payment is already being sent');
  const { sats } = await reviewPayment({ to: invoice });
  await walletFor(pubkey);
  if (panelPaying.has(invoice)) throw codedError('already-paying', 'This payment is already being sent');
  panelPaying.add(invoice);
  try {
    return await withPayInFlight(() => withPayLock(pubkey, async () => {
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
