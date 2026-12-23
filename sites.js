// Which account a site uses, and what it may do.
//
// Extracted from Sidecar's background.js. The storage keys keep their sidecar_ names because
// the copied modules (core-sources.json) read some of them; this extension's storage is its own.

// ---- storage helpers ----
function sget(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}
function sset(obj) {
  return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
}

function sgetSession(keys) {
  return new Promise((resolve) => chrome.storage.session.get(keys, resolve));
}
function ssetSession(obj) {
  return new Promise((resolve) => chrome.storage.session.set(obj, resolve));
}

async function getConfiguredRelays() {
  return (await sget('sidecar_relays')).sidecar_relays || RELAY_POLICY.defaultRelayMap();
}

// ---- getRelays(): the account's relays, not Coaster's (#274) ----
//
// A client asks getRelays() where to publish, and was told the bootstrap set whatever
// the account declared or chose. The answer now comes from relay-policy.js, the rule
// the panel posts by, for the account the site is bound to.
//
// From the panel's LAST KNOWN relay list, not a live lookup. Clients ask as they log
// in and wait on the answer, and the worker has no relay pool to ask with. That list
// is kept current from both sides: the panel saves every list it resolves, and the
// background saves every kind:10002 it signs (rememberSignedRelayList below), so an
// edit made in any client lands here the moment it is signed.
const RELAY_POLICY = self.SidecarRelayPolicy;
const NIP65_STORE = 'sidecar_nip65'; // { [pubkey]: { read, write, at } }, shared with the panel

async function relaysForAccount(pubkey) {
  const got = await sget(['sidecar_relays', 'sidecar_settings', NIP65_STORE]);
  const configured = got.sidecar_relays || DEFAULT_RELAYS;
  const settings = got.sidecar_settings || {};
  const nip65Only = !!(pubkey && settings.nip65OnlyBy && settings.nip65OnlyBy[pubkey]);
  const rec = pubkey && got[NIP65_STORE] && got[NIP65_STORE][pubkey];
  const list = rec && Array.isArray(rec.read) && Array.isArray(rec.write) && (rec.read.length || rec.write.length)
    ? { read: rec.read, write: rec.write }
    : null;
  return RELAY_POLICY.relayMap({ list, configured, bootstrap: !nip65Only });
}

// Serialized for the same reason the panel's writes are: every write is a
// read-modify-write of one object shared by every account.
let nip65StoreWrites = Promise.resolve();
function rememberSignedRelayList(ev) {
  if (!ev || ev.kind !== 10002 || !/^[0-9a-f]{64}$/.test(ev.pubkey || '')) return nip65StoreWrites;
  const list = RELAY_POLICY.listFromTags(ev.tags);
  nip65StoreWrites = nip65StoreWrites.then(async () => {
    const all = { ...((await sget(NIP65_STORE))[NIP65_STORE] || {}) };
    if (list) all[ev.pubkey] = { read: list.read, write: list.write, at: Date.now() };
    else delete all[ev.pubkey]; // a published empty list is a real "no list"
    await sset({ [NIP65_STORE]: all });
  }).catch(() => {});
  return nip65StoreWrites;
}
// ---- per-site account binding ----
// A web client caches the pubkey from its last getPublicKey() and has no way to
// learn about an account switch. So we PIN each host to the account it logged in
// with: session-shaped requests (signEvent, nip04/nip44, relay auth) keep signing
// as the bound identity regardless of which account is globally active.
// getPublicKey() is the exception: it's a login — the site is asking "who are you
// now?" — so it follows the globally-active account and re-pairs the host to it
// (see handleNostrRpc). Log out of a site, switch accounts in the panel, log back
// in, and the site follows; open sessions on other sites never desync.
const SITE_ACCTS_KEY = 'sidecar_site_accounts';

async function getSiteAccount(host) {
  return ((await sget(SITE_ACCTS_KEY))[SITE_ACCTS_KEY] || {})[host] || null;
}
async function getAllSiteAccounts() {
  return (await sget(SITE_ACCTS_KEY))[SITE_ACCTS_KEY] || {};
}
async function setSiteAccount(host, pubkey) {
  const all = (await sget(SITE_ACCTS_KEY))[SITE_ACCTS_KEY] || {};
  if (all[host] === pubkey) return; // no-op when already bound (called on every RPC)
  all[host] = pubkey;
  await sset({ [SITE_ACCTS_KEY]: all });
}
// A payment or a wallet read pairs a site that has no account yet, and never moves one that
// has. Its account was worked out when it began, and the person may have picked another for the
// site since: on this payment's own card, on another one, or in the panel.
async function pairSiteIfUnpaired(host, pubkey) {
  const bound = await getSiteAccount(host);
  if (bound && (await KS.hasAccount(bound))) return;
  await setSiteAccount(host, pubkey);
}
async function clearSiteAccount(host) {
  const all = (await sget(SITE_ACCTS_KEY))[SITE_ACCTS_KEY] || {};
  delete all[host];
  await sset({ [SITE_ACCTS_KEY]: all });
}
async function clearSiteAccountsForPubkey(pubkey) {
  const all = (await sget(SITE_ACCTS_KEY))[SITE_ACCTS_KEY] || {};
  let changed = false;
  for (const h of Object.keys(all)) if (all[h] === pubkey) { delete all[h]; changed = true; }
  if (changed) await sset({ [SITE_ACCTS_KEY]: all });
  await removeAuthorizedAccountEverywhere(pubkey);
}

// ---- multi-login safeguard: accounts that have signed in per host ----
// The binding above is a single account per host. But multi-login clients
// (Jumble, YakiHonne, Ditto, …) keep several sessions on ONE host and only tell
// us which account they mean at getPublicKey (login) — never at signing time,
// and their event templates carry no pubkey. So once 2+ of your accounts have
// used a host, the single binding can silently reflect the wrong slot. We track
// the SET of accounts that have acted on each host; a host with 2+ is "shared",
// and content signs there confirm who's posting when the binding and your active
// account disagree (see handleNostrRpc).
const SITE_AUTHZ_KEY = 'sidecar_site_authorized';

// ---- opt-out of the multi-login safeguard, per host ----
//
// The safeguard above is right by default and wrong for a particular user: one who runs
// a single client, switches identity in Coaster rather than in the client, and would
// rather Coaster just sign as whatever is active than be asked every time. Their argument
// is sound as far as it goes. Coaster cannot see which slot the client has selected, and
// they are volunteering to be the one who keeps the two in step.
//
// HOST-SCOPED, NOT ACCOUNT-SCOPED, and that is not an implementation detail. "Do not ask
// me which account on this host" is a claim about the host. Storing it per account would
// let account A opt out while account B has not, on the one host where the whole point is
// that several accounts share it, and the request would be answered differently depending
// on which of them happened to be bound.
//
// WHAT IT COSTS, so nobody has to guess later: with this on, a client displaying account
// A while Coaster is switched to B will publish as B, with no prompt. On Nostr that is
// public and irreversible. The setting exists because a user asked for it with their eyes
// open; the UI says this in as many words, and it is off everywhere until turned on.
const SITE_ALWAYS_ACTIVE_KEY = 'sidecar_site_always_active';

async function getAllAlwaysActive() {
  return (await sget(SITE_ALWAYS_ACTIVE_KEY))[SITE_ALWAYS_ACTIVE_KEY] || {};
}
async function isAlwaysActiveHost(host) {
  return (await getAllAlwaysActive())[host] === true;
}
async function setAlwaysActiveHost(host, on) {
  const all = await getAllAlwaysActive();
  if (on) all[host] = true;
  else delete all[host];
  await sset({ [SITE_ALWAYS_ACTIVE_KEY]: all });
}
// Forgetting a site forgets this with it: a host the user has erased must not keep a
// standing instruction to skip the check if they ever visit it again.
async function clearAlwaysActiveHost(host) {
  const all = await getAllAlwaysActive();
  if (!(host in all)) return;
  delete all[host];
  await sset({ [SITE_ALWAYS_ACTIVE_KEY]: all });
}

// Per-host opt-out for Lightning invoice/payment prompts ("Not expecting this?
// Disable invoices on this site."). Keeps window.nostr signing working while
// silencing WebLN and page-detected invoice prompts on that host until re-enabled
// under Activity -> Connected sites (or cleared when the site is forgotten).
const SITE_INVOICES_DISABLED_KEY = 'sidecar_invoices_disabled';

async function getAllInvoicesDisabled() {
  return (await sget(SITE_INVOICES_DISABLED_KEY))[SITE_INVOICES_DISABLED_KEY] || {};
}
async function isInvoicesDisabled(host) {
  return !!host && (await getAllInvoicesDisabled())[host] === true;
}
async function setInvoicesDisabled(host, disabled) {
  if (!host) return;
  const all = await getAllInvoicesDisabled();
  if (disabled) all[host] = true;
  else delete all[host];
  await sset({ [SITE_INVOICES_DISABLED_KEY]: all });
  if (disabled) {
    // Reject any other queued payment prompts from this host so a burst of
    // unsolicited invoices stops immediately instead of surfacing one by one.
    const toDrop = queue
      .filter((e) => e.host === host && e.scope === 'webln' && e.method === 'sendPayment')
      .map((e) => e.id);
    for (const id of toDrop) settlePrompt(id, 'reject');
  }
}
async function clearInvoicesDisabled(host) {
  if (!host) return;
  const all = await getAllInvoicesDisabled();
  if (!(host in all)) return;
  await setInvoicesDisabled(host, false);
}

async function getAllAuthorized() {
  return (await sget(SITE_AUTHZ_KEY))[SITE_AUTHZ_KEY] || {};
}
// Accounts on `host` that STILL EXIST (a deleted account can't make a host shared).
async function getAuthorizedAccounts(host) {
  const list = (await getAllAuthorized())[host] || [];
  const existing = [];
  for (const pk of list) if (await KS.hasAccount(pk)) existing.push(pk);
  return existing;
}
async function addAuthorizedAccount(host, pubkey) {
  const all = await getAllAuthorized();
  const list = all[host] || [];
  if (list.includes(pubkey)) return;
  list.push(pubkey);
  all[host] = list;
  await sset({ [SITE_AUTHZ_KEY]: all });
}
async function removeAuthorizedAccount(host, pubkey) {
  const all = await getAllAuthorized();
  if (!all[host]) return;
  all[host] = all[host].filter((pk) => pk !== pubkey);
  if (!all[host].length) delete all[host];
  await sset({ [SITE_AUTHZ_KEY]: all });
}
async function removeAuthorizedAccountEverywhere(pubkey) {
  const all = await getAllAuthorized();
  let changed = false;
  for (const h of Object.keys(all)) {
    const next = all[h].filter((pk) => pk !== pubkey);
    if (next.length !== all[h].length) { changed = true; if (next.length) all[h] = next; else delete all[h]; }
  }
  if (changed) await sset({ [SITE_AUTHZ_KEY]: all });
}
async function clearAuthorizedForHost(host) {
  const all = await getAllAuthorized();
  if (!all[host]) return;
  delete all[host];
  await sset({ [SITE_AUTHZ_KEY]: all });
}

// Resolve which account a host signs as: its valid binding, else the active
// account. Does NOT persist — we bind only after a request actually succeeds
// (see handleNostrRpc), so rejected/unused sites leave no stale binding.
async function resolveSiteAccount(host) {
  const bound = await getSiteAccount(host);
  if (bound && (await KS.hasAccount(bound))) return bound;
  return KS.getActivePubkey();
}

// ---- signing activity log (newest first, capped) ----
const ACTIVITY_KEY = 'sidecar_activity';
const ACTIVITY_MAX = 200;
// One change at a time: two entries written at once each read the same list, and the second
// write dropped the first one's entry.
let activityTurn = Promise.resolve();
function changeActivity(fn) {
  const run = activityTurn.then(async () => {
    await sset({ [ACTIVITY_KEY]: fn((await sget(ACTIVITY_KEY))[ACTIVITY_KEY] || []) });
  });
  activityTurn = run.catch(() => {});
  return run;
}
function logActivity(entry) {
  return changeActivity((cur) => [entry, ...cur].slice(0, ACTIVITY_MAX));
}
