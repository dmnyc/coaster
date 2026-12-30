// window.nostr: what a page may do, which account does it, and when to ask.
//
// Extracted from Sidecar's background.js, not rewritten.

// ---- deletions on a trusted site (signing-policy.js, chargeDeletions) ----
// In session storage, so the count outlives this worker's naps.
const DELETE_LOG_KEY = 'sidecar_deletion_log'; // `host|pubkey` -> [{ t, n }]
// One at a time: a page firing fifty at once must not have each one read the same count.
let deletionTurn = Promise.resolve();
function withDeletionLog(fn) {
  const run = deletionTurn.then(async () => {
    const all = (await sgetSession(DELETE_LOG_KEY))[DELETE_LOG_KEY] || {};
    const out = fn(all);
    await ssetSession({ [DELETE_LOG_KEY]: all });
    return out;
  });
  deletionTurn = run.catch(() => {});
  return run;
}
// True when these deletions need a card. Counted here when they do not.
function deletionsNeedCard(host, pubkey, count) {
  return withDeletionLog((all) => {
    const key = host + '|' + pubkey;
    const r = globalThis.SidecarSigningPolicy.chargeDeletions(all[key], count, Date.now());
    all[key] = r.log;
    return r.ask;
  });
}
// The card was answered. A yes starts the count over, and the ones waiting behind it go
// through until it runs out again, as the card said. A no covers everything waiting.
async function settleDeletionCard(action, host, pubkey) {
  const waiting = () => queue.filter((e) => e.state !== 'interrupted' && e.data &&
    e.data.manyDeletions && e.host === host && e.data.activePubkey === pubkey);
  if (action === 'reject') {
    for (const e of waiting()) settlePrompt(e.id, 'reject', { swept: true });
    return;
  }
  await withDeletionLog((all) => { delete all[host + '|' + pubkey]; });
  for (const e of waiting()) {
    if (await deletionsNeedCard(host, pubkey, e.data.manyDeletions.count)) continue;
    settlePrompt(e.id, 'once', { uncounted: true, swept: true });
  }
}

// ---- app-data burst coalescing ----
// Clients like Primal fire a SERIES of app-data (NIP-78, kind:30078) signs on
// load/account-switch — sync settings, home feeds, membership — each awaited, so
// they never share the queue and can't be batched. On a shared host every one
// forces its own confirm, which is both maddening and self-defeating (it trains
// users to reflex-approve). After the user explicitly confirms one such sign, we
// auto-approve further signs of the SAME low-stakes kind, SAME account, SAME host
// for a short window. Scoped tightly: only these app-config kinds (a site
// spamming its own kind:30078 is harmless — it's app-namespaced data, not a note
// or DM), only the account the user just confirmed, and only briefly. A different
// kind, account, or host still confirms; the window is short enough that a
// realistic client account-switch can't slip inside it.
const COALESCE_KINDS = new Set([30078]);
const COALESCE_WINDOW_MS = 60000;
const contentGrants = new Map(); // `host|pubkey|kind` -> expiry ms

// ---- "you keep approving this": the Trust nudge and the graduated offer ----
// A tally of one-time approvals, used two ways. A sign card asks one question, "may this
// happen?", and only earns the second, "should it stop asking?", once the same site has
// asked the same account for the same KIND a few times: then the next card for that kind
// grows one row offering to stop (the standing kind grant, or on a shared-identity host
// the 30-minute window). Every other card that offers Trust (a login, a decrypt, an
// encrypt) keeps the older line pointing at Trust after a few approvals of any of those.
// So a sign tally is keyed host|pubkey|kind and everything else host|pubkey; the two
// never feed each other, because Trust is not on a sign card to point at.
//
// chrome.storage.session, NOT a Map — same reasoning as relax-grants.js spells out.
// The MV3 service worker is evicted after ~30s idle, and the gap between two
// approvals is however long the user takes, so an in-memory tally resets between
// almost every pair and never reaches the threshold. (That was the first cut of this,
// and it simply never fired.) The 60s coalesce grants above can stay in memory
// precisely because their window is shorter than the eviction timer.
//
// Session storage also has exactly the retention this wants: survives eviction,
// clears on browser restart. It catches a habit within one browsing session rather
// than accumulating a record of which sites someone uses.
const APPROVE_NUDGE_AFTER = 3;
const APPROVE_COUNT_KEY = 'sidecar_approve_counts';
// `kind` absent: the Trust nudge's tally for the pair. Present: one sign kind's tally.
function approveCountKey(host, pubkey, kind) {
  return host + '|' + pubkey + (kind == null ? '' : '|' + kind);
}
async function approveCountMap() {
  return (await sgetSession(APPROVE_COUNT_KEY))[APPROVE_COUNT_KEY] || {};
}
async function approveCount(host, pubkey, kind) {
  return (await approveCountMap())[approveCountKey(host, pubkey, kind)] || 0;
}
async function bumpApproveCount(host, pubkey, kind) {
  const m = await approveCountMap();
  const k = approveCountKey(host, pubkey, kind);
  m[k] = (m[k] || 0) + 1;
  await ssetSession({ [APPROVE_COUNT_KEY]: m });
}
async function shouldNudgeTrust(host, pubkey) {
  return (await approveCount(host, pubkey)) >= APPROVE_NUDGE_AFTER;
}
// Taking the offer (or turning it down) settles one kind's question, so its tally starts
// over. Trusting or blocking settles every question for the pair, so `kind` absent clears
// the pair's own tally and every kind tally under it.
async function clearApproveCount(host, pubkey, kind) {
  const m = await approveCountMap();
  if (kind != null) {
    delete m[approveCountKey(host, pubkey, kind)];
  } else {
    const pair = approveCountKey(host, pubkey);
    for (const k of Object.keys(m)) if (k === pair || k.startsWith(pair + '|')) delete m[k];
  }
  await ssetSession({ [APPROVE_COUNT_KEY]: m });
}
// Forgetting a site erases what it earned, and the tally is part of that: left behind, the
// first card after a Forget would carry the earned row (and on a one-account host, Always
// sign) for a site the user had just wiped. Every account's tally for the host, every kind.
async function clearApproveCountsForHost(host) {
  const m = await approveCountMap();
  const prefix = host + '|';
  for (const k of Object.keys(m)) if (k.startsWith(prefix)) delete m[k];
  await ssetSession({ [APPROVE_COUNT_KEY]: m });
}
async function clearAllApproveCounts() {
  await ssetSession({ [APPROVE_COUNT_KEY]: {} });
}
// What the graduated row offers on this card, or null. `eligible` is graduatedCapable
// (and an approval actually being asked); the row appears once this kind has collected
// APPROVE_NUDGE_AFTER one-time approvals from this host for this account, never before.
async function graduatedOfferFor(eligible, host, pubkey, kind, sharedIdentity) {
  if (!eligible) return null;
  const count = await approveCount(host, pubkey, kind);
  if (count < APPROVE_NUDGE_AFTER) return null;
  return { mode: sharedIdentity ? 'relax' : 'always', count };
}
// Count one decided card toward the tallies above. `graduated` is whether this sign card
// could carry the graduated row (graduatedCapable, with an approval actually asked).
//
// `uncounted` marks a settle that is not its own approval: a sibling swept by a fresh
// grant, a member of a batch after its first (one batch card is one approval), or a
// request re-collapsed into a relax window that opened while it waited.
//
// Sign cards count per kind, and only the kinds the graduated row can serve. Taking the
// offer (the grant or the window) or turning it down ("Not now") settles the question, so
// that kind's count starts over; a plain Sign adds one; a rejection counts for nothing.
// Everything else feeds the Trust nudge as before: only 'once', since 'relax' or 'trust'
// IS acting on that advice, and a getPublicKey settled by the login-burst flush is the
// same one approval, not another.
async function recordApprovalTally(method, decision, host, pubkey, kind, graduated) {
  if (!decision || decision.uncounted === true) return;
  if (method === 'signEvent') {
    if (!graduated) return;
    const settled = decision.declineGraduated === true || kindGrantWanted(decision) ||
      (decision.action !== 'once' && decision.action !== 'reject');
    if (settled) await clearApproveCount(host, pubkey, kind);
    else if (decision.action === 'once') await bumpApproveCount(host, pubkey, kind);
    return;
  }
  if (method === 'getPublicKey' && decision.coalesced === true) return;
  if (decision.action === 'once') await bumpApproveCount(host, pubkey);
}
function grantKey(host, pubkey, kind) { return host + '|' + pubkey + '|' + kind; }
function hasContentGrant(host, pubkey, kind) {
  const exp = contentGrants.get(grantKey(host, pubkey, kind));
  if (!exp) return false;
  if (Date.now() >= exp) { contentGrants.delete(grantKey(host, pubkey, kind)); return false; }
  return true;
}
function grantContent(host, pubkey, kind) {
  contentGrants.set(grantKey(host, pubkey, kind), Date.now() + COALESCE_WINDOW_MS);
}

// Every short-lived "yes" a site has earned in this worker's memory: the app-data window above,
// the login-burst window above and the decrypt-burst window below. Forgetting a site ends them,
// along with its saved tier, grants and binding. Left running, one more sign inside the window
// went through with no card and quietly bound the forgotten site again.
function forgetStandingApprovals(host) {
  const prefix = host + '|';
  for (const k of [...contentGrants.keys()]) if (k.startsWith(prefix)) contentGrants.delete(k);
  for (const k of [...decryptGrants.keys()]) if (k.startsWith(prefix)) decryptGrants.delete(k);
  for (const k of [...pubkeyGrants.keys()]) if (k.startsWith(prefix)) pubkeyGrants.delete(k);
}

// ---- decrypt-burst coalescing ----
// A client loading a DM inbox can fire dozens of nip04/nip44.decrypt calls at
// once — one per event it's trying to read (and a sloppy one, like gamestr.io,
// sprays them at every event, most of which aren't even addressed to you). At
// the default "ask" tier that's one prompt per message: a signer flood. So the
// user's decision on the FIRST decrypt covers the whole same-host, same-account
// burst: allow flushes the already-queued siblings through and opens a short
// window so late arrivals skip the prompt too; reject drops the burst. Scoped
// tightly — only decrypt methods, only that host+account, only briefly, and the
// window is set solely by the explicit approval (never extended by the
// auto-approved siblings), so the decryption-oracle exposure stays bounded. This
// still requires a real first approval, so it never silently decrypts for a site
// you haven't OK'd — much narrower than "Trust this site".
const DECRYPT_METHODS = new Set(['nip04.decrypt', 'nip44.decrypt']);
const DECRYPT_WINDOW_MS = 60000;
const decryptGrants = new Map(); // `host|pubkey` -> expiry ms
function decryptGrantKey(host, pubkey) { return host + '|' + pubkey; }
function hasDecryptGrant(host, pubkey) {
  const exp = decryptGrants.get(decryptGrantKey(host, pubkey));
  if (!exp) return false;
  if (Date.now() >= exp) { decryptGrants.delete(decryptGrantKey(host, pubkey)); return false; }
  return true;
}
function grantDecrypt(host, pubkey) {
  decryptGrants.set(decryptGrantKey(host, pubkey), Date.now() + DECRYPT_WINDOW_MS);
}
// Propagate one decrypt decision to the rest of the same-host, same-account burst
// already sitting in the queue. `coalesced: true` on the resolution marks these
// as auto-approved so they don't re-trigger the grant/flush (bounded window).
function flushDecryptSiblings(host, pubkey, action) {
  const me = String(pubkey || '').trim().toLowerCase();
  for (const e of [...queue]) {
    if (e.state === 'interrupted' || !e.data) continue;
    if (!DECRYPT_METHODS.has(e.method)) continue;
    if (e.data.host !== host || e.data.activePubkey !== pubkey) continue;
    if (e.data.secretWarning) continue;
    const peer = e.data.params && typeof e.data.params.pubkey === 'string'
      ? e.data.params.pubkey.trim().toLowerCase() : '';
    if (peer && peer === me) continue; // never coalesce self-decrypts
    const cb = callbacks.get(e.id);
    if (cb && !cb.settled) settlePrompt(e.id, action, { coalesced: true });
  }
}

// ---- login-burst coalescing (getPublicKey) ----
// A web app often asks for the public key from every component that mounts, so opening one
// site queued seventeen identical "wants to see your public key" cards (pollerama.fun).
// Every one of them returns the same npub, so there is nothing for a second card to show
// and nothing hidden behind the first: the user's answer to one covers the rest of that
// host's queue for that account. Approve (or Trust) settles the waiting siblings as 'once'
// and carries the account chosen in the switcher with them; Reject drops them all.
//
// A late arrival from the same load gets a short window, set only by an explicit approval
// (never extended by a coalesced sibling). It is far shorter than the decrypt window on
// purpose: every getPublicKey is a login, the one moment someone can pick another account,
// and a deliberate sign-out and back in a minute later must still get its card.
const PUBKEY_WINDOW_MS = 20000;
const pubkeyGrants = new Map(); // `host|pubkey` -> expiry ms
function pubkeyGrantKey(host, pubkey) { return host + '|' + pubkey; }
function hasPubkeyGrant(host, pubkey) {
  const exp = pubkeyGrants.get(pubkeyGrantKey(host, pubkey));
  if (!exp) return false;
  if (Date.now() >= exp) { pubkeyGrants.delete(pubkeyGrantKey(host, pubkey)); return false; }
  return true;
}
function grantPubkey(host, pubkey) {
  pubkeyGrants.set(pubkeyGrantKey(host, pubkey), Date.now() + PUBKEY_WINDOW_MS);
}
// Settle the rest of the same-host, same-account getPublicKey backlog with one decision.
// `coalesced: true` marks them so they neither extend the window nor count as approvals.
function flushPubkeySiblings(host, pubkey, action, extra) {
  for (const e of [...queue]) {
    if (e.state === 'interrupted' || !e.data) continue;
    if (e.method !== 'getPublicKey') continue;
    if (e.data.host !== host || e.data.activePubkey !== pubkey) continue;
    const cb = callbacks.get(e.id);
    if (cb && !cb.settled) settlePrompt(e.id, action, Object.assign({}, extra, { coalesced: true }));
  }
}

// Timed "relax approvals" grant lives in relax-grants.js (loaded via
// importScripts above, exposed as RELAX / self.SidecarRelax) so it can be unit-
// tested in isolation — see test/relax-grant.test.js. It's the user-opted escape
// hatch from the shared-host per-sign confirm; see that module for the full
// safety rationale (per-(host,pubkey) scoping, control-kind exclusion, and the
// re-login/lock revocation hooks wired into handleNostrRpc and lockKeystore).

// ============================================================================
// Page RPC handling (window.nostr.*)
// ============================================================================

// A genuine NIP-42 AUTH event (kind 22242): its only tags are `relay` and
// `challenge`, its content is empty (per spec), and its timestamp is close to
// now. We auto-approve only these — a kind-22242 event carrying arbitrary tags,
// content, or a skewed created_at is treated as a normal signing request that
// needs the user's approval, so the exemption can't be used as a silent oracle.
const NIP42_MAX_CLOCK_SKEW = 600; // seconds
function isNip42AuthEvent(ev) {
  if (!ev || ev.kind !== 22242 || !Array.isArray(ev.tags)) return false;
  let hasRelay = false;
  let hasChallenge = false;
  for (const t of ev.tags) {
    if (!Array.isArray(t) || typeof t[0] !== 'string') return false;
    if (t[0] === 'relay') {
      if (typeof t[1] !== 'string' || !t[1]) return false;
      hasRelay = true;
    } else if (t[0] === 'challenge') {
      if (typeof t[1] !== 'string' || !t[1]) return false;
      hasChallenge = true;
    } else {
      return false; // any other tag ⇒ not a plain auth event
    }
  }
  if (!hasRelay || !hasChallenge) return false;
  if (ev.content != null && ev.content !== '') return false;
  if (ev.created_at != null) {
    const skew = Math.abs(Math.floor(Date.now() / 1000) - Number(ev.created_at));
    if (!Number.isFinite(skew) || skew > NIP42_MAX_CLOCK_SKEW) return false;
  }
  return true;
}

// ---- signEvent request shape ----
// NIP-07 says signEvent takes an event template, and pages get that wrong in ways
// that used to surface at the worst possible moment. A page that sent the event as a
// JSON string, positionally in an array, or not at all produced an approval card
// reading "Kind —" with no tag count and no content preview — nothing for the user to
// judge — and then, AFTER they approved, nostr-tools threw "can't serialize event with
// wrong or missing properties" from inside the signer. The site reported an opaque
// failure and the user went and posted from another client.
//
// So the shape is settled here, before anything is queued. A prompt that cannot say
// what it is signing is worse than a refusal.
//
// Liberal about three unambiguous mistakes, because the alternative is a dead end for
// something we can read perfectly well:
//   - the event may arrive as params.event, as params itself, or as a JSON string
//     (pages ported from NIP-46, where params is [json], do this);
//   - a numeric-string kind ("1") is coerced to a number. This one is the quiet
//     hazard: it LABELS correctly by accident (object keys stringify, so
//     APPROVAL_KIND_LABELS["1"] hits) while silently taking the wrong branch in every
//     kind check we make — COALESCE_KINDS.has, RELAX.neverRelaxes, the 9734 zap test,
//     isNip42AuthEvent's 22242, and BASELINE's TRACKED.has. That last one is the
//     destructive-overwrite guard, so a kind:"3" follow-list wipe would skip its
//     warning entirely;
//   - absent created_at / tags / content are filled in, never overwritten. A client
//     that deliberately backdates an event keeps its timestamp.
//
// Anything still unreadable throws, with a message the page can show its user.
//
// Returns a fresh { event } — the object that gets queued, previewed, AND signed, so
// the approval card and the signature can never describe different events. Junk keys
// the page sent alongside are dropped (nothing downstream reads them for signEvent).
function normalizeTagValue(v) {
  if (v == null) return ''; // ['p', pk, undefined] → an empty relay hint, which is what it meant
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null; // objects/arrays have no sane string form — better to refuse than sign "[object Object]"
}
function normalizeSignEventParams(params) {
  let ev = params && (params.event || params);
  if (typeof ev === 'string') {
    try { ev = JSON.parse(ev); } catch (_) {
      throw new Error("signEvent: the event isn't valid JSON");
    }
  }
  if (!ev || typeof ev !== 'object' || Array.isArray(ev)) {
    throw new Error('signEvent: expected an event object (NIP-07 signEvent takes one event)');
  }
  const rawKind = typeof ev.kind === 'string' && /^\d+$/.test(ev.kind.trim()) ? Number(ev.kind.trim()) : ev.kind;
  if (!Number.isInteger(rawKind) || rawKind < 0) {
    throw new Error('signEvent: event.kind must be a non-negative integer');
  }
  const rawTags = ev.tags == null ? [] : ev.tags;
  if (!Array.isArray(rawTags)) throw new Error('signEvent: event.tags must be an array');
  const tags = [];
  for (const t of rawTags) {
    if (!Array.isArray(t)) throw new Error('signEvent: every entry in event.tags must be an array');
    const out = [];
    for (const v of t) {
      const s = normalizeTagValue(v);
      if (s === null) throw new Error('signEvent: tag values must be strings');
      out.push(s);
    }
    tags.push(out);
  }
  if (ev.content != null && typeof ev.content !== 'string') {
    throw new Error('signEvent: event.content must be a string');
  }
  const created_at = ev.created_at == null ? Math.floor(Date.now() / 1000) : ev.created_at;
  if (!Number.isInteger(created_at)) {
    throw new Error('signEvent: event.created_at must be a Unix timestamp in seconds');
  }
  // Spread first so a client-stamped pubkey (the applesauce author hint read below)
  // survives, then overwrite with the normalized fields.
  return { event: Object.assign({}, ev, { kind: rawKind, tags, content: ev.content == null ? '' : ev.content, created_at }) };
}

// A shape fingerprint for a REFUSED request, recorded to Activity so a recurrence
// documents itself. The original report of this failure arrived with no payload to
// look at, because a refusal left no trace anywhere: the page got the error and
// Coaster remembered nothing.
//
// Types and structure ONLY. No content, no tag values, no pubkeys — we refused to sign
// this thing, so keeping a copy of it would be the wrong trade. The kind value is the
// one exception: a bare event kind identifies nobody and is the single most useful
// field for working out which client sent it.
function describeSignEventShape(params) {
  const shapeOf = (v) =>
    v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;
  const out = { params: shapeOf(params), event: shapeOf(params && params.event) };
  const ev = params && (params.event || params);
  if (ev && typeof ev === 'object' && !Array.isArray(ev)) {
    out.kind = shapeOf(ev.kind);
    out.tags = shapeOf(ev.tags);
    out.content = shapeOf(ev.content);
    out.created_at = shapeOf(ev.created_at);
    if (typeof ev.kind === 'number') out.kindValue = ev.kind;
    else if (typeof ev.kind === 'string' && ev.kind.length <= 12) out.kindValue = ev.kind;
  }
  return out;
}

// ---- what we just sealed, so the NEXT prompt can say what is in it ----
//
// An app that encrypts something is almost always about to ask us to sign the event
// carrying it (#305: "the event signing request only shows the encrypted payload"). We
// hold the plaintext at encrypt time and threw it away; keeping it for a moment lets the
// second card show what the first one sealed, instead of 400 characters of base64.
//
// Deliberately narrow, because this is plaintext held in memory:
//   - keyed by host AND account AND the exact ciphertext, so one site can never see what
//     another sealed, and a different account's text is a different key;
//   - in the service worker only, which MV3 evicts after about 30 seconds idle, so it is
//     gone long before it could be called a store. A sign that arrives after eviction
//     falls back to showing ciphertext, which is exactly today's behavior;
//   - capped, size-limited, and swept by the minute even while the worker stays warm.
const SEAL_METHODS = new Set(['nip04.encrypt', 'nip44.encrypt']);
const SEAL_TTL_MS = 120000;
const SEAL_MAX = 20;
// Page-written text, so without a cap a hostile page could park megabytes here under
// repeat encrypts. Every approval surface clamps its display far below this, and anything
// longer simply gets the ciphertext fallback, which is the ordinary sign card anyway.
const SEAL_MAX_CHARS = 2048;
const SEAL_SWEEP_ALARM = 'coaster-seal-sweep';
const sealedText = new Map();
const sealKey = (host, pubkey, ciphertext) => host + '|' + pubkey + '|' + ciphertext;

function sweepSealed(now = Date.now()) {
  for (const [k, v] of sealedText) {
    if (now - v.at > SEAL_TTL_MS) sealedText.delete(k);
  }
}

// The TTL is enforced on read, so a warm worker that nobody re-asks would otherwise hold
// plaintexts for as long as it happens to live. One repeating minute alarm bounds that.
// Alarms survive a worker restart where the map does not, so the first tick after a
// restart finds an empty map and clears itself; no stale alarm outlives its purpose.
function armSealSweep() {
  if (sealedText.size && globalThis.chrome && globalThis.chrome.alarms) {
    globalThis.chrome.alarms.create(SEAL_SWEEP_ALARM, { periodInMinutes: 1 });
  }
}

function rememberSealed(host, pubkey, ciphertext, plaintext, toSelf) {
  if (!host || !pubkey || !ciphertext || typeof plaintext !== 'string' || !plaintext) return;
  if (plaintext.length > SEAL_MAX_CHARS) return; // oversized: the fallback is ciphertext
  sweepSealed(); // a write is also a chance to drop what time already killed
  sealedText.set(sealKey(host, pubkey, ciphertext), { text: plaintext, toSelf: !!toSelf, at: Date.now() });
  // Oldest out first: a Map iterates in insertion order, and re-setting a key moves it.
  while (sealedText.size > SEAL_MAX) sealedText.delete(sealedText.keys().next().value);
  armSealSweep();
}

function recallSealedInfo(host, pubkey, ciphertext) {
  const hit = sealedText.get(sealKey(host, pubkey, ciphertext));
  if (!hit) return null;
  if (Date.now() - hit.at > SEAL_TTL_MS) {
    sealedText.delete(sealKey(host, pubkey, ciphertext));
    return null;
  }
  return { text: hit.text, toSelf: !!hit.toSelf };
}

function recallSealed(host, pubkey, ciphertext) {
  const hit = sealedText.get(sealKey(host, pubkey, ciphertext));
  if (!hit) return '';
  if (Date.now() - hit.at > SEAL_TTL_MS) {
    sealedText.delete(sealKey(host, pubkey, ciphertext));
    return '';
  }
  return hit.text;
}

// A SITE THAT ALREADY HOLDS A SECRET IS NOT ASKED AGAIN TO READ IT BACK. The decrypt gate
// below stops a wallet connection, signer link or private key on its way to the page. A
// wallet app keeps its connection encrypted to the account and decrypts it on every load,
// so the gate asked on every visit, and once for each of the several reads a login makes.
// Handing the page a secret it already holds tells it nothing new, so the gate remembers
// which secrets each site has held, per account: one it encrypted itself, or one the user
// allowed once. Only a fingerprint is kept, a SHA-256 of host, account and the decrypted
// text, never the text; for the account's own wallets, the mark
// SECRET_RELEASE_WALLET covers all of them, and only the user's Allow sets it (see walletHere):
// a site that encrypted one wallet holds that one, not the others. A different secret, another
// site or another account still asks, and forgetting the site, blocking it or removing
// the account forgets these too.
const SECRET_RELEASE_KEY = 'sidecar_secret_releases';
const SECRET_RELEASE_PER_PAIR = 16;
const SECRET_RELEASE_PAIRS = 256;
// Stored in a pair's list in place of a fingerprint: the site may read this account's own
// wallet connections, by the calm card's Allow.
const SECRET_RELEASE_WALLET = 'own-wallets';
// The cards already on screen, so reads made at the same moment wait on one answer.
const secretReleasesAsking = new Map();

// The name a card gives one of the accounts saved here: its own, or its short npub.
function accountLabel(accounts, pubkey) {
  const a = (accounts || []).find((x) => x.pubkey === pubkey);
  const npub = self.NostrTools.nip19.npubEncode(pubkey);
  return (a && a.name) || npub.slice(0, 10) + '…' + npub.slice(-6);
}
async function secretFingerprint(host, pubkey, text) {
  const bytes = new TextEncoder().encode(host + '\n' + pubkey + '\n' + text);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}
async function secretReleaseMap() {
  const m = (await sget(SECRET_RELEASE_KEY))[SECRET_RELEASE_KEY];
  return m && typeof m === 'object' ? m : {};
}
async function hasSecretRelease(host, pubkey, fp) {
  const list = (await secretReleaseMap())[host + '|' + pubkey];
  return Array.isArray(list) && list.includes(fp);
}
async function rememberSecretRelease(host, pubkey, fp) {
  const m = await secretReleaseMap();
  const k = host + '|' + pubkey;
  const list = (Array.isArray(m[k]) ? m[k] : []).filter((x) => x !== fp);
  list.push(fp);
  delete m[k]; // re-added last, so the oldest pair is the first key
  // The user's Allow for the account's wallets is never pushed out by what a site encrypts.
  const allowed = list.includes(SECRET_RELEASE_WALLET) ? [SECRET_RELEASE_WALLET] : [];
  m[k] = [...allowed, ...list.filter((x) => x !== SECRET_RELEASE_WALLET).slice(allowed.length - SECRET_RELEASE_PER_PAIR)];
  const keys = Object.keys(m);
  for (const old of keys.slice(0, Math.max(0, keys.length - SECRET_RELEASE_PAIRS))) delete m[old];
  await sset({ [SECRET_RELEASE_KEY]: m });
}
// host and pubkey both given: one pair. Only host: every account on it. Only pubkey: every
// site for that account.
async function forgetSecretReleases(host, pubkey) {
  const m = await secretReleaseMap();
  for (const k of Object.keys(m)) {
    const cut = k.lastIndexOf('|');
    const h = k.slice(0, cut);
    const pk = k.slice(cut + 1);
    if ((host == null || h === host) && (pubkey == null || pk === pubkey)) delete m[k];
  }
  await sset({ [SECRET_RELEASE_KEY]: m });
}

async function handleNostrRpc(method, params, host, sendResponse, originWindowId, origin) {
  try {
    if (!host) throw new Error('Missing host');
    await KS.ensureLoaded(); // rehydrate unlocked session if the SW was restarted
    if (!(await KS.isInitialized())) throw new Error('Coaster has no accounts set up yet');

    let signKind = null;
    let signEvent = null;
    if (method === 'signEvent') {
      // Throws on an unreadable event — before the queue, the prompt, and the key.
      try {
        params = normalizeSignEventParams(params);
      } catch (e) {
        // Leave a trace before rethrowing. `rejected` marks a request Coaster itself
        // refused on shape; it is NOT a user rejection (those aren't logged — nothing
        // reached the key, and the user already knows they said no).
        const shape = describeSignEventShape(params);
        try {
          await logActivity({ ts: Date.now(), host, method, kind: null, rejected: e.message, shape });
        } catch (_) { /* bookkeeping must not change the answer the page gets */ }
        throw e;
      }
      signEvent = params.event;
      signKind = signEvent.kind; // guaranteed an integer from here down
    }

    // The identity this request signs as. getPublicKey is a login: it
    // establishes identity, so it follows the globally-active account (and, on
    // success, re-pairs the host to it below). Everything session-shaped —
    // signEvent, nip04/nip44, relay auth — stays pinned to the account the host
    // logged in with, so open sessions never desync on a panel account switch.
    //
    // One exception: applesauce-based clients (noStrudel and friends) stamp the
    // intended author's pubkey on the event template. That's the client
    // explicitly naming which identity it wants, so when it names another
    // account we hold, honor it — the requested account's own per-site
    // permissions still gate the signature below, so a site can never quietly
    // reach an identity that hasn't approved it.
    //
    // NAMING AND SWITCHING ARE TWO DIFFERENT FACTS, and only one of them used to be
    // recorded. authorSwitched answers "did we have to move off the binding", which is
    // what the relay-auth exemption and the re-pin below want. The shared-identity
    // confirm wants the other question, "did the client say who it means", and reading
    // it off authorSwitched meant a client that named the SAME account as the binding
    // was treated as having named nothing: we would confirm, and default the signature
    // to the globally active account, which is the one identity the client just told us
    // it did not want. noStrudel stamps the author today, so that is a live path to a
    // post published under an account the client explicitly asked us not to use.
    let activePubkey;
    let authorSwitched = false;
    let authorNamed = false;
    let relaxJustGrantedFor = null; // the account a 'relax' decision on this request opened a window for
    let pickedSwitch = false; // the user picked another account on this request's card (one-shot, see below)
    const boundPubkey = await getSiteAccount(host);
    if (method === 'getPublicKey') {
      activePubkey = await KS.getActivePubkey();
    } else {
      activePubkey = await resolveSiteAccount(host);
      const rawAuthor = signEvent && typeof signEvent.pubkey === 'string' ? signEvent.pubkey.trim() : '';
      const requestedAuthor = POLICY.normalizePubkeyHex(rawAuthor);
      if (requestedAuthor && (await KS.hasAccount(requestedAuthor))) {
        authorNamed = true;
        if (requestedAuthor !== activePubkey) {
          activePubkey = requestedAuthor;
          authorSwitched = true;
        }
      } else if (requestedAuthor) {
        // The client explicitly stamped a 64-hex pubkey that Coaster does not hold.
        // Fail closed rather than silently falling back to another account.
        throw new Error('The requested signing account is not in Coaster');
      }
    }
    if (!activePubkey) throw new Error('No active Coaster account');

    // `let`, not `const`: the shared-identity block below can swap activePubkey to
    // the active account, and the permission status must follow the account that
    // will actually sign (see the recompute there).
    let status = await PERMS.getPermissionStatus(activePubkey, host, method); // allow | reject | ask
    if (status === 'reject') throw new Error('This site is blocked in Coaster');

    // NIP-42 relay auth (kind 22242) is an automatic, ephemeral connection-auth
    // event that relays request frequently; an interactive prompt for it
    // guarantees client-side timeouts ("Signer did not respond in time"). Treat
    // it as pre-approved for any non-blocked site ALREADY authorized for this
    // account — an unvisited site must still ask before learning the user's
    // pubkey or obtaining a signed NIP-42 proof. Only a *well-formed* auth event
    // qualifies (see isNip42AuthEvent): relay + challenge tags only, near-current
    // timestamp, no arbitrary payload. An auth event naming a DIFFERENT account
    // than the site's binding never gets the exemption.
    const isRelayAuth = method === 'signEvent' && !authorSwitched && isNip42AuthEvent(signEvent);

    // Multi-login safeguard. A "content sign" — a note, reaction, DM, or profile
    // edit, but NOT relay auth — carries your identity publicly. On a host where
    // 2+ of your accounts have signed in (a multi-login client), the single
    // binding can't be trusted to match the slot the client is showing, and the
    // client never names the account at signing time.
    //
    // Critically, this ALWAYS confirms on a shared host — not just when the
    // binding and active account disagree. A binding/active AGREEMENT is not
    // evidence of correctness: the client's own switcher can flip which slot is
    // selected with zero signal to Coaster, so "our two guesses match" can still
    // both be wrong relative to what the page is showing (e.g. Jumble displaying
    // account A while Coaster's binding and active account both happen to be B —
    // there is no disagreement for us to detect, yet the post would go out under
    // the wrong identity). Only an explicit confirm from the user closes that
    // gap, since only the user can see the client's UI.
    const isContentSign =
      (method === 'signEvent' && !isRelayAuth) ||
      method === 'nip04.encrypt' || method === 'nip44.encrypt';

    // App-data sync (NIP-78, kind:30078 &c. — the COALESCE_KINDS set) is
    // replaceable, app-namespaced state, NOT an attributable social post: no
    // client renders it in a feed as "you said X", and a wrong-account write is
    // low-value and self-healing (the next sync overwrites it). The shared-
    // identity confirm below exists to stop a note/reaction/DM going out under
    // the wrong identity — a risk app-data doesn't carry — so we exempt it: it
    // never triggers that confirm, and on a shared host (where "Trust this site"
    // is hidden, so it can't be elevated out of the ask tier any other way) it
    // auto-allows outright for already-authorized accounts. A block still applies,
    // the account still resolves to the site's binding, and every sign is still
    // logged to Activity. Users who want to see each one can turn the exemption
    // off with the "Confirm background app-data syncs" setting.
    const sensitiveAppData =
      method === 'signEvent' && !isRelayAuth && POLICY.isSensitiveAppDataEvent(signEvent);
    const isAppDataSync =
      method === 'signEvent' && !isRelayAuth && !sensitiveAppData && signKind != null && COALESCE_KINDS.has(signKind);
    const appDataExempt =
      isAppDataSync &&
      ((await sget('sidecar_settings')).sidecar_settings || {}).confirmDataSync !== true;

    let sharedIdentity = false;
    let authorizedPool = null;
    // Whether 2+ of your accounts have logged into this host (a multi-login
    // client). Drives both the shared-identity confirm and the app-data
    // auto-allow, so we resolve it once for either content sign or exempt sync.
    let sharedHost = false;
    let authorized = isRelayAuth ? await getAuthorizedAccounts(host) : null;
    // Read once, up here, because it settles whether this host is a multi-login client
    // for EVERY content sign — the graduated row keys on that fact, and a client naming
    // the author must not hide it: a named-author sign skips the who's-posting confirm,
    // so keying the row on the confirm would let a shared client earn a standing grant
    // past the very check the host's shape exists to keep. The switch says "Don't ask
    // which account" over a note reading "Posts may not match the client", and a client
    // stamping the author is precisely the case that note is about, so honoring the
    // stamp there would answer the opposite of what was turned on. The read is
    // content-signs-only, so nothing else pays for it.
    const alwaysActive = isContentSign ? await isAlwaysActiveHost(host) : false;
    if (isContentSign || appDataExempt) {
      authorized = await getAuthorizedAccounts(host);
      sharedHost = authorized.length >= 2;
      if ((alwaysActive || !authorNamed) && sharedHost && isContentSign && !appDataExempt) {
        // The opt-out suppresses the CONFIRM and nothing else. It must not touch
        // sharedHost, which also drives appDataAutoAllow below: clearing that would make
        // app-data signs start asking, which is more prompts rather than fewer and the
        // exact opposite of what this setting is for.
        sharedIdentity = !alwaysActive;
        if (sharedIdentity) authorizedPool = authorized;
        // Default to the active account when it's authorized here — that's the
        // one the user just deliberately chose in Coaster, and the one our own
        // guidance tells them to keep in sync with the client's selected slot.
        // The opt-out takes this same account; all it skips is being asked.
        const globalActive = await KS.getActivePubkey();
        if (authorized.includes(globalActive) && globalActive !== activePubkey) {
          activePubkey = globalActive;
          // `status` above was computed for the binding account; re-evaluate it
          // for the account we just swapped to and honor a block on THIS account.
          // Without this, a site blocked for the active account could still be
          // signed via the default swap (the explicit-switch path already
          // re-checks; this closes the default-path gap).
          status = await PERMS.getPermissionStatus(activePubkey, host, method);
          if (status === 'reject') throw new Error('This site is blocked in Coaster');
        }
        if (POLICY.shouldForceConfirmForAlwaysActive(alwaysActive, authorized, globalActive)) {
          // The user enabled "Always sign as active account", but the globally active
          // account has never been authorized on this host. Never silently fall back
          // to a different account's binding — confirm instead.
          sharedIdentity = true;
          authorizedPool = authorized;
        }
      }
    }

    // Whether `activePubkey` has already been authorized on this host (either in
    // `authorized` or currently pinned as `boundPubkey`). Silent auto-allow paths
    // (NIP-42 relay auth, Auto Zaps, shared-host app-data sync) require this so an
    // arbitrary website the user never logged into cannot silently obtain signatures.
    const hostAuthorized = POLICY.isHostAuthorized(authorized, boundPubkey, activePubkey);

    // Self-peer detection for nip04/nip44 encrypt & decrypt. Self-decrypts are
    // never coalesced (so reading peer DMs never opens a silent window to read
    // self-encrypted wallet/signer settings), and encrypting a secret to a
    // third-party pubkey triggers an explicit exfiltration warning.
    const peerPubkey = params && typeof params.pubkey === 'string'
      ? POLICY.normalizePubkeyHex(params.pubkey.trim())
      : '';
    const isSelfPeer = !!peerPubkey && peerPubkey === activePubkey;

    // Suspicious signEvent tripwire (script/XSS worm payloads and embedded wallet,
    // remote-signer, or private-key secrets in event content or recently sealed
    // plaintext). Overrides every silent allow path.
    const sealedInfo =
      method === 'signEvent' && params && params.event && typeof params.event.content === 'string'
        ? recallSealedInfo(host, activePubkey, params.event.content)
        : null;
    const suspicious = method === 'signEvent' && !isRelayAuth
      ? POLICY.checkSuspiciousSignEvent(signEvent, {
          sealedPlaintext: sealedInfo ? sealedInfo.text : '',
          sealedToSelf: sealedInfo ? sealedInfo.toSelf : false,
          activePubkey,
        })
      : null;

    // Pre-encrypt exfiltration gate: encrypting a wallet connection, remote signer,
    // or private key to a DIFFERENT pubkey always requires explicit acknowledgement.
    let secretWarning = null;
    if (SEAL_METHODS.has(method) && !isSelfPeer && params && typeof params.plaintext === 'string') {
      const foundSecret = POLICY.findEmbeddedSecret(params.plaintext);
      if (foundSecret) {
        secretWarning = { direction: 'encrypt', kind: foundSecret.kind };
      }
    }
    const hasSecurityWarning = !!(suspicious || secretWarning);

    // App-data burst coalescing: if the user just confirmed this exact
    // (host, account, kind) app-data sign, auto-approve the rest of the serial
    // burst without re-nagging. Only bypasses the confirm/ask — never a block
    // (that already threw above) or an unlock. (When the sync exemption above is
    // active this rarely fires — an exempt sync isn't confirmed to begin with —
    // but it still covers the non-shared "ask" host, where a deliberate ask tier
    // is honored and the exemption's auto-allow doesn't apply.)
    const coalesced = isContentSign && !sensitiveAppData && !hasSecurityWarning &&
      signKind != null && COALESCE_KINDS.has(signKind) &&
      hasContentGrant(host, activePubkey, signKind);
    if (coalesced) sharedIdentity = false;

    const needsKey = SIGNER.needsPrivateKey(method);
    const needUnlock = needsKey && KS.isLocked();
    // A RELAY LOGIN FROM A TAB NOBODY IS LOOKING AT DOES NOT ASK FOR THE PIN. Relays ask for
    // NIP-42 auth on every connection, so a client tab restored at browser start, or sitting
    // on another desktop, put up an unlock window that came from nowhere: there was no tab
    // to be seen, and the relays it held open waited on it. Declined quietly instead; the
    // client logs in again on its next connection once Coaster is unlocked. A relay login
    // from the tab in front still asks, and so does anything a person does.
    if (isRelayAuth && needUnlock && origin && origin.inView === false) {
      throw new Error('Coaster is locked');
    }
    // An exempt app-data sync auto-allows on a shared host for an already-authorized
    // account — the only place it otherwise couldn't escape the ask tier. On a
    // non-shared host it stays on the normal ask tier + coalescing, so a deliberate
    // "ask" is still honored.
    const appDataAutoAllow = appDataExempt && sharedHost && hostAuthorized;
    // Decrypt-burst coalescing: within the short window opened by an explicit
    // decrypt approval (see grantDecrypt), further decrypts from the same host +
    // account skip the prompt. Never applies to self-decrypts (params.pubkey ===
    // activePubkey) so reading peer DMs can never open a silent window to decrypt
    // self-encrypted wallet/signer settings. Never bypasses a block or an unlock.
    const decryptCoalesced = DECRYPT_METHODS.has(method) && !isSelfPeer &&
      hasDecryptGrant(host, activePubkey);
    // Login-burst window (see grantPubkey): the same promise for getPublicKey. Same limits.
    const pubkeyCoalesced = method === 'getPublicKey' && hasPubkeyGrant(host, activePubkey);
    // Timed "relax approvals" window: a user-opted auto-approve for this
    // (host, account). Like the coalesce grants it only bypasses the prompt —
    // never a block (already threw above) or an unlock (still required below).
    // High-risk kinds (control, replaceable, deletions, payments, auth) never relax,
    // so the worst abuse still gets a per-sign confirm even mid-window.
    // Split from relaxActive (below) so the "kind of request relax ever covers"
    // half can ride along on the queued entry — see driveOnce()'s re-collapse,
    // which re-checks RELAX.has() right before a prompt surfaces.
    const relaxEligible = isContentSign && !RELAX.neverRelaxes(signKind);
    const relaxActive = relaxEligible && !hasSecurityWarning && (await RELAX.has(host, activePubkey));
    if (relaxActive) sharedIdentity = false;

    // Persistent per-kind auto-approve (#482): a standing grant saved from the
    // graduated row's "Always sign". Sign-event kinds only, and only kinds a grant
    // may ever cover (isGrantableKind — never control, replaceable, deletion,
    // zap-request, or auth kinds). Split from kindGrantActive (below) so the
    // "does a grant cover this kind" half is computed once for the payload flag too.
    const kindGrantEligible = method === 'signEvent' && !isRelayAuth &&
      KINDS.isGrantableKind(signKind);
    const signDTag = kindGrantEligible ? KINDS.dTagOf(signEvent) : null;

    // Destructive-overwrite check. Kinds 0/3/10000 REPLACE their previous version, so
    // a client publishing a short or empty list wipes the real one everywhere. Compare
    // against what Coaster last signed and, if this looks like a wipe, always confirm —
    // even on a trusted site and even mid relax window, on the same reasoning that
    // exempts the account/wallet-control kinds: losing your whole follow list is not
    // something to auto-approve. Purely local state, so it costs no network time.
    // Fails open (null) — it can raise a confirm, never suppress one.
    //
    // From a site, a follow list that grows by hundreds at once is checked too (growth):
    // it is the shape a client's account mix-up takes, one account's follows signed as
    // another's. And with more than one account the finding names this one, so "Drops
    // Coaster's follows" cannot be read as your main account's. Only for the tracked
    // kinds, so no other sign pays for the account lookup.
    let destructive = null;
    if (method === 'signEvent' && !isRelayAuth && BASELINE.isTracked(signKind)) {
      let name = '';
      try {
        const accts = ((await KS.getState()) || {}).accounts || [];
        const acct = accts.length > 1 ? accts.find((x) => x.pubkey === activePubkey) : null;
        name = (acct && acct.name) || '';
      } catch (_) {}
      destructive = await BASELINE.check(activePubkey, signEvent, { growth: true, name });
    }

    // A standing grant for this (host, account, kind[, d]) signs without asking,
    // EXCEPT on a shared host when the client did not name the author (sharedIdentity
    // is true): a grant saved before a second account logged in must never silently
    // bypass the multi-login safeguard. Sensitive app-data (30078 wallet/NWC) and
    // security-flagged requests never silently bypass via standing kind grants.
    const kindGrantHas = kindGrantEligible && !destructive && !sensitiveAppData && !hasSecurityWarning &&
      (await KINDS.has(host, activePubkey, signKind, signDTag));

    // A trusted site deletes without a card, up to a limit: past it, one card for the run. A
    // Request to Vanish always gets one, since nothing brings the account's events back.
    const vanish = method === 'signEvent' && signKind === 62;
    let manyDeletions = null;
    const deletionCount = method === 'signEvent' && signKind === 5 ? POLICY.deletionCount(signEvent) : null;
    if (deletionCount && status === 'allow' && !sharedIdentity &&
        await deletionsNeedCard(host, activePubkey, deletionCount)) {
      manyDeletions = { count: deletionCount, max: POLICY.DELETE_LIMIT };
    }

    const autoPolicy = POLICY.evaluateAutoAllow({
      alwaysAsk: vanish || !!manyDeletions,
      hostAuthorized,
      destructive,
      suspicious: hasSecurityWarning,
      sharedIdentity,
      isRelayAuth,
      appDataExempt,
      sharedHost,
      zapAutoEligible: false, // Coaster has no Auto Zaps
      kindGrantHas,
      coalesced,
      decryptCoalesced,
      pubkeyCoalesced,
      relaxActive,
      status,
    });
    const needApproval = autoPolicy.needApproval;

    // THE GRADUATED OFFER. A sign card asks only "may this happen?"; "should it stop
    // asking?" is earned by repetition, per (host, account, kind). Only kinds that can carry
    // a standing grant ever take part, by the same eligibility the grant handler enforces
    // (KINDS.isGrantableKind: never profiles, follow/mute and other replaceable lists,
    // deletions, zap requests, relay auth or wallet control), and never on a destructive
    // overwrite. A kind that can never be granted never shows the row and never counts.
    //
    // What the row offers follows the HOST, not the card. On a host where two or more
    // accounts are signed in, the row never offers a standing grant: a grant would sign
    // past the who's-posting check, and a client naming the author skips that very check
    // (sharedIdentity is false for it), so an Always offer there would let a shared
    // client earn a permanent sign-as-one-identity grant. The row offers the 30-minute
    // window instead — every grantable kind can also relax (RELAX.neverRelaxes names a
    // subset of what isGrantableKind refuses), so the window is always available where
    // the grant was. On a one-account host the row offers the grant, as before.
    // Sign events only: encrypt and decrypt cards never carry the row or the hint,
    // whatever their count against the pair.
    const graduatedCapable = method === 'signEvent' &&
      (sharedHost ? relaxEligible : kindGrantEligible) && !destructive;

    // Every getPublicKey is a login, and a login is the safe moment to pick an
    // identity: whatever pubkey we return is the identity the site adopts from
    // here on, so offering the account switcher in the prompt can't desync
    // anything. A shared-identity content sign also offers the switcher — scoped
    // to the accounts that have actually logged into this host. Other session
    // methods never offer it: their identity is fixed by the binding.
    const canOfferAccountSwitch = method === 'getPublicKey' || sharedIdentity;

    // Set below when this very request opens a relax window, so the rebind
    // block further down (which drops a now-stale relax window on an account
    // change) can tell "stale window for the account we're leaving" apart from
    // "the window we just opened for the account we're arriving at" — see there.

    // Once unlocked, signing only needs site approval — no PIN re-entry.
    if (needApproval || needUnlock) {
      const promptSettings = (await sget('sidecar_settings')).sidecar_settings || {};
      const st = await KS.getState();
      const acct = st.accounts.find((a) => a.pubkey === activePubkey);
      const otherAccounts = canOfferAccountSwitch
        ? st.accounts
            .filter((a) => a.pubkey !== activePubkey)
            // Shared-identity: you can only post as an account that's logged into
            // this host — never silently introduce a new identity to the site.
            .filter((a) => !sharedIdentity || authorizedPool.includes(a.pubkey))
            .map((a) => ({
              pubkey: a.pubkey,
              npub: self.NostrTools.nip19.npubEncode(a.pubkey),
              name: a.name || '',
              picture: a.picture || '',
            }))
        : null;
      // Accounts offerable in the "wrong account" escape: exactly the ones the switcher
      // above CANNOT offer. Two exclusions, for two different reasons.
      //
      // The resolved signer (activePubkey) — detaching to re-pick the identity already on
      // screen is a no-op with extra steps.
      //
      // Anything already in `otherAccounts` — that's the switcher's own list, and those
      // accounts can be picked up there without canceling anything. Subtracting it keeps
      // the two lists disjoint, so the prompt never shows the same account twice under two
      // different actions. Derived from `otherAccounts` itself rather than re-deriving the
      // condition, so the two stay complementary if that filter ever changes.
      //
      // This is what closes the gap that shipped first: on a SHARED host the switcher is
      // scoped to accounts already authorized here (never silently introduce a new identity
      // to a site), and the escape used to be suppressed on shared hosts because "the real
      // switcher is already showing". Both guards are individually right, and together they
      // left a user with three accounts and two signed in unable to reach the third at all.
      //
      // The GLOBALLY active account sorts first. On a host pinned to someone else it's
      // both the likeliest pick and the one the user already chose in Coaster, so it
      // shouldn't be buried in an eight-row list.
      const globalActivePubkey = await KS.getActivePubkey();
      const offeredInSwitcher = new Set((otherAccounts || []).map((a) => a.pubkey));
      const escapeAccounts = st.accounts
        .filter((a) => a.pubkey !== activePubkey && !offeredInSwitcher.has(a.pubkey))
        .map((a) => ({
          pubkey: a.pubkey,
          npub: self.NostrTools.nip19.npubEncode(a.pubkey),
          name: a.name || '',
          picture: a.picture || '',
          active: a.pubkey === globalActivePubkey,
        }));
      escapeAccounts.sort((x, y) => (y.active ? 1 : 0) - (x.active ? 1 : 0));

      // For encrypt/decrypt, translate the counterparty's hex pubkey to an npub so
      // the prompt can show a recognizable identity instead of raw hex. Pure offline
      // encoding — no relay lookup. Falls back to the raw hex if it isn't valid.
      let peerNpub = null;
      if (params && params.pubkey && /\.(encrypt|decrypt)$/.test(method)) {
        try { peerNpub = self.NostrTools.nip19.npubEncode(params.pubkey); } catch (_) {}
      }
      // If this is a sign whose content we sealed moments ago, hand the plaintext to the
      // card. Only ever to the PROMPT, never back to the page, and only for the same host
      // and account that asked us to encrypt it.
      const sealed =
        method === 'signEvent' && params && params.event && typeof params.event.content === 'string'
          ? recallSealed(host, activePubkey, params.event.content)
          : '';
      const decision = await openPrompt({
        host,
        // The asking tab, when it is not the one in view: the card says so and can bring it
        // forward, so a request is never from nowhere.
        hiddenTabId: origin && origin.inView === false && origin.tabId != null ? origin.tabId : null,
        method,
        params,
        // Exact page origin derived from sender.url (scheme + host + port), used by both
        // approval surfaces to check whether a kind 27235 HTTP-auth destination matches
        // the asking page's own origin.
        pageOrigin: (origin && origin.pageOrigin) || '',
        sealed,
        peerNpub,
        activePubkey,
        npub: self.NostrTools.nip19.npubEncode(activePubkey),
        accountName: (acct && acct.name) || '',
        accountPicture: (acct && acct.picture) || '',
        needUnlock,
        needApproval,
        sharedIdentity,
        relaxEligible,
        // May THIS card save the standing per-kind grant (#482)? Computed by the
        // same eligibility the grant handler enforces, so the offer and the write
        // cannot drift. The cards act on it only through the graduated row's
        // "Always sign" (graduatedOffer, mode 'always'). The `d` tag rides along
        // so both surfaces can say what future requests the grant would cover
        // (one record, when the event carries a `d`). Never on a shared-identity
        // card: there the per-sign confirm is the guard, and a grant would sign
        // past the very check the card exists for.
        canKindGrant: kindGrantEligible && !destructive && !sharedIdentity && !sharedHost,
        kindDTag: signDTag,
        // The shared caption's count: how many accounts have signed in to this
        // host (0 when the host isn't shared, or the ask is a pure unlock).
        sharedCount: sharedIdentity ? (authorizedPool ? authorizedPool.length : 0) : 0,
        // True once this (host, account) has been approved one-time a few times over —
        // the prompt turns it into a line pointing at Trust. Suppressed while a
        // destructive warning is showing: that screen is asking for full attention on
        // what's about to be lost, and "trust this site to stop asking" is the last
        // advice it should be carrying.
        //
        // And only on a card that offers Trust at all. A sign card never does (its own
        // offer is graduatedOffer below), a shared-identity confirm hides the button
        // (trusting the site cannot stop a question asked on every sign), and so does a
        // pure unlock (nothing to approve), so a nudge there points at nothing.
        nudgeTrust: method !== 'signEvent' && !destructive && !sharedIdentity && needApproval && (await shouldNudgeTrust(host, activePubkey)),
        // The graduated row (see graduatedCapable): null, or what to offer and how many
        // one-time approvals of this kind earned it. Never on a pure unlock.
        graduatedOffer: await graduatedOfferFor(graduatedCapable && needApproval, host, activePubkey, signKind, sharedHost),
        // The quiet shortcut, asks 2 and 3 of a kind: the row's relax path offered
        // earlier and quieter, for anyone already in a run of same-kind signs. Never on
        // the first ask of a kind (first contact stays pristine: one button, one exit),
        // never once the earned row is up (that is the loud version of the same
        // question), and the UIs hide it on batch cards (a batch is settled whole).
        // Clicking it is a 'relax' decision like any other: the window opens, this card
        // signs, and the kind's count starts over.
        relaxHint: !!(graduatedCapable && needApproval &&
          (await approveCount(host, activePubkey, signKind)) >= 1),
        // The "wrong account" escape: offer the account list on any content sign where
        // the user holds more than one account and no switcher is already on screen.
        //
        // Deliberately NOT gated on detecting that the account is "pinned" (a binding,
        // or a client-stamped author). The first cut tried that and it was wrong twice
        // over. Pin detection can only ever REMOVE a working way out, and it misses the
        // case that matters most: a client showing account A while Coaster's active
        // account is B, with nothing pinned and nothing stamped. Coaster cannot see the
        // client's UI, so it cannot detect that at all — only the user can, and this is
        // the control they need in order to say so.
        //
        // The cost of being generous is one muted collapsed line on prompts that did not
        // need it. The cost of being clever was no route out at all.
        //
        // isContentSign already excludes relay auth (see its definition), so there is no
        // separate !isRelayAuth term. sharedIdentity means the real switcher is already
        // showing, and two account pickers on one signing screen is worse than none.
        // No !sharedIdentity term and no account-count term: both are now implied by
        // escapeAccounts being non-empty. When the switcher already covers every other
        // account the subtraction empties this list on its own, so the escape disappears
        // without needing to reason about shared hosts separately.
        wrongAccountEscape: isContentSign && escapeAccounts.length > 0,
        allAccounts: escapeAccounts,
        // Auto-lock is off, so this unlock is the once-per-browser-session one rather
        // than an idle timeout. The UI says so — otherwise "Never" looks broken to
        // someone who set it and is then asked for a PIN the next morning.
        autoLockNever: resolveSettings(promptSettings).autoLockMinutes === 0,
        manyDeletions, // null, or { count, max }
        deletionCount, // how many things a kind 5 names, for the card's row
        destructive, // null, or { kind, type, from, to, lost, fields, message }
        suspicious, // null, or { type: 'script-injection' | 'secret-leak', secretKind? }
        secretWarning, // null, or { direction: 'encrypt', kind }; a read's comes later, once it is decrypted
        sensitiveAppData,
        level: await PERMS.getLevel(activePubkey, host),
        otherAccounts: otherAccounts && otherAccounts.length ? otherAccounts : null,
      }, originWindowId);
      if (manyDeletions && !decision.swept && !decision.reason &&
          (decision.action === 'reject' || decision.action === 'once')) {
        await settleDeletionCard(decision.action, host, activePubkey);
      }
      if (decision.action === 'reject') {
        // A rejection counts for nothing, but "Not now" then Reject still turned the
        // offer down, so recordApprovalTally starts that kind's count over.
        await recordApprovalTally(method, decision, host, activePubkey, signKind, graduatedCapable && needApproval);
        throw rejectionError(decision);
      }

      // Security-flagged cards can only be approved once (or rejected/blocked/detached):
      // never let them mint Trust, a relax window, or a standing kind grant, or count
      // toward the graduated tally. Sensitive 30078 app-data never mints a kind grant.
      if (hasSecurityWarning && decision && decision.action !== 'block' && decision.action !== 'detach') {
        decision.action = 'once';
        decision.alwaysKind = false;
        decision.grantContent = false;
        decision.uncounted = true;
      } else if (sensitiveAppData && decision && decision.alwaysKind) {
        decision.alwaysKind = false;
        decision.uncounted = true;
      }

      // Resolve a chosen switch-to account BEFORE block/trust, so those apply to
      // the account actually signing, not the one the prompt originally opened with.
      if (
        canOfferAccountSwitch &&
        decision.switchToPubkey &&
        decision.switchToPubkey !== activePubkey &&
        otherAccounts &&
        otherAccounts.some((a) => a.pubkey === decision.switchToPubkey)
      ) {
        const switchedStatus = await PERMS.getPermissionStatus(decision.switchToPubkey, host, method);
        if (switchedStatus === 'reject') throw new Error('This site is blocked in Coaster for that account');
        activePubkey = decision.switchToPubkey;
        pickedSwitch = true;
        // A pick on a shared-identity confirm is one-shot: it names the signer for THIS
        // event and nothing more. "Confirm who's posting each time" is a promise, and
        // depositing the user on the picked account after one signature breaks it — the
        // globally active account stays where the user left it. Login cards are the
        // exception: there the pick sets the client's identity up, and sticky is the point.
        if (method === 'getPublicKey') await switchActive(activePubkey);
      }

      // "Wrong account" escape: detach this host from the account it's pinned to, make
      // the chosen account active, and REJECT this signature.
      //
      // DETACH (clear the binding), not rebind (write a new one). This is the same
      // primitive behind Settings -> Sites -> "Use <account>" (switchSiteModal in
      // sidepanel.js), so both routes leave identical state and there's one behavior to
      // reason about rather than two. Clearing means the next getPublicKey re-pairs the
      // host to whatever is active — which is why setActive below is the line that
      // actually decides who the user comes back as, not the clear.
      //
      // Deliberately not "sign this one as them": the event the client built carries the
      // pubkey the client still has cached, so signing it under another identity yields
      // one correct event and then silent reverts on the next. Rejecting means the client
      // re-asks after the user reconnects, at which point getPublicKey runs and both
      // sides agree on the identity for real.
      if (decision.action === 'detach') {
        const target = decision.detachPubkey;
        if (!target || !(await KS.hasAccount(target))) {
          throw new Error('That account is no longer available');
        }
        if ((await PERMS.getPermissionStatus(target, host, method)) === 'reject') {
          throw new Error('This site is blocked in Coaster for that account');
        }
        await clearSiteAccount(host);
        await switchActive(target);
        // The relax window was earned by the identity we're leaving. Left standing it
        // would auto-approve the next request for the one arriving — a grant the user
        // never gave to that account.
        await RELAX.revokeForHost(host);
        syncRelaxBadge();
        const tgt = st.accounts.find((a) => a.pubkey === target);
        throw new Error(
          'Detached ' + host + '. Switch to ' + ((tgt && tgt.name) || 'that account') +
          ' there or sign in with it — the site is still using the old identity.'
        );
      }

      if (decision.action === 'block') {
        await clearApproveCount(host, activePubkey);
        await PERMS.setLevel(activePubkey, host, 'blocked');
        await forgetSecretReleases(host, activePubkey);
        throw new Error('This site is now blocked');
      }
      if (decision.action === 'trust') {
        await clearApproveCount(host, activePubkey);
        await PERMS.setLevel(activePubkey, host, 'trusted');
      }
      // The standing per-kind grant (#482): the graduated row's "Always sign"
      // turned this one approval into a grant for (host, account, kind[, d]).
      // Validated against the same eligibility the row was offered under — a decision
      // surface cannot mint a grant for a kind no card may offer it on (and
      // 'trust' supersedes it: a broader tier was chosen, so the flag is only
      // honored on 'once'). Granted for the account that actually signs, which
      // is why this sits after the switcher resolution above.
      if (kindGrantWanted(decision) && kindGrantEligible && !destructive && !sharedHost) {
        await KINDS.grant(host, activePubkey, signKind, signDTag);
        // The burst queued behind this card is the exact nuisance the grant
        // exists for: settle the matching entries now instead of walking the
        // person through one prompt per sibling. Same shape as driveOnce()'s
        // relax re-collapse — settlePrompt('once') lets each entry proceed
        // through its own handleNostrRpc (unlock, logging, baseline), and the
        // settled guard makes an already-decided entry a no-op. The queue was
        // just emptied from under a possibly-visible card, so re-drive the
        // surface (next head, or close a stale popup) and ping the panel.
        // `uncounted`: a swept sibling is this one approval, not another toward the tally.
        const swept = KINDS.matchTargets(queue, host, activePubkey, signKind, signDTag);
        for (const id of swept) settlePrompt(id, 'once', { uncounted: true });
        if (swept.length) { driveDisplay(); broadcastQueue(); }
      }
      // Tally the one-time approvals so the card can eventually offer to stop asking.
      await recordApprovalTally(method, decision, host, activePubkey, signKind, graduatedCapable && needApproval);
      // 'relax' → open a timed auto-approve window for this (host, account), then
      // proceed like 'once'. The risk acceptance happened in the prompt UI.
      if (decision.action === 'relax') {
        // ONE SIGNING ACCOUNT AT A TIME, by default: opening a window for this account
        // ends any other account's, on every site.
        if (!(await relaxPerAccount())) await RELAX.revokeOtherAccounts(activePubkey);
        await RELAX.grant(host, activePubkey, decision.relaxMs || RELAX.DEFAULT_MS);
        relaxJustGrantedFor = activePubkey;
        syncRelaxBadge();
        // The moment-cue: the bar and the badge carry the state, but a window that
        // starts while the eyes are on the client is easy to miss. Say it out loud,
        // the same way a payment in flight announces itself.
        const accts = ((await KS.getState()) || {}).accounts || [];
        const who = accts.find((x) => x.pubkey === activePubkey);
        chrome.runtime.sendMessage({ type: 'COASTER_EVENT', event: 'relaxStarted',
          host, name: (who && who.name) || '' }).catch(() => {});
      }
      // 'once' | 'trust' | 'relax' → proceed (after a successful unlock, if one was needed)
    }

    let result;
    if (method === 'getRelays') {
      result = await relaysForAccount(activePubkey);
    } else {
      const privBytes = needsKey ? await KS.getPrivkey(activePubkey) : null;
      result = await SIGNER.perform(method, params, privBytes, activePubkey);
    }
    // Post-decrypt secret gate: inspect the decrypted plaintext BEFORE returning it
    // to the page. If it contains a wallet connection, recovery phrase, remote signer, or private key,
    // require explicit user acknowledgement (overriding Trusted, decrypt coalescing,
    // and relax) without ever displaying the raw secret on the card. Asked once per
    // secret, site and account (see SECRET_RELEASE_KEY), and for an account's own wallet
    // once per site, on a calm card (walletHere).
    if (DECRYPT_METHODS.has(method) && typeof result === 'string') {
      const decryptedSecret = POLICY.findEmbeddedSecret(result);
      // YOUR OWN WALLET, ON A SITE THIS ACCOUNT LOGGED INTO, GETS A CALM CARD, ONCE PER SITE.
      // A wallet app keeps its connection, or a backup of it on the relays, encrypted to the
      // account, and restoring it is what logging in there is for. The read is usually
      // expected, so the card only asks whether it was: one card covers every wallet the site
      // reads (a login checks several backups), and an Allow covers the site from then on.
      // It is still a card, past Trusted and Auto-sign, because a compromised client that
      // never used your wallet reads it the same way. A page can also be signed in from before
      // Coaster was here, so its first request is this read: the card just allowed for it, or
      // Trust, counts as a login does, as it will below when the site is recorded.
      // A recovery phrase of your own gets the same calm card in its own words. Its Allow covers
      // that phrase alone, never the next one: a connection can be cut off, but a phrase that got
      // out cannot be taken back.
      // WHOSE KEY IT IS DECIDES THE COLOR. Red is for the key to one of the accounts saved here:
      // whoever reads that has the account. Every other secret (a wallet connection or signer link
      // in a message, a key that is not yours) turns up in ordinary use, as an app opens the
      // messages of the account that signed in, so it gets a calm card, asked once for that text.
      // It is still a card, past Trusted and Auto-sign: a compromised client asks the same way.
      const holder = decryptedSecret
        ? POLICY.whosePrivateKey(result, (nsec) => {
          const key = self.NostrTools.nip19.decode(nsec);
          return key.type === 'nsec' ? self.NostrTools.getPublicKey(key.data) : '';
        }, ((await KS.getState()).accounts || []).map((a) => a.pubkey))
        : { own: '', whose: '' };
      const walletHere = !!decryptedSecret && !holder.own && (decryptedSecret.kind === 'wallet' || decryptedSecret.kind === 'seed') &&
        isSelfPeer && (hostAuthorized || needApproval || status === 'allow');
      const ownFp = decryptedSecret ? await secretFingerprint(host, activePubkey, result) : '';
      const releaseFp = walletHere && decryptedSecret.kind === 'wallet' ? SECRET_RELEASE_WALLET : ownFp;
      // This very text, held before, or covered by the Allow for the account's wallets.
      const released = !!decryptedSecret &&
        ((await hasSecretRelease(host, activePubkey, ownFp)) || (walletHere && (await hasSecretRelease(host, activePubkey, releaseFp))));
      const releaseKey = host + '|' + activePubkey + '|' + releaseFp;
      // A read of the same secret already on a card waits on that card's answer.
      let asking = decryptedSecret && !released ? secretReleasesAsking.get(releaseKey) : null;
      if (decryptedSecret && !released && !asking && !(await hasSecretRelease(host, activePubkey, releaseFp))) {
        // Looked again after the await: another read may have put the card up meanwhile.
        asking = secretReleasesAsking.get(releaseKey);
        if (!asking) {
          // Set before anything awaits, so a read arriving meanwhile finds this card. The
          // answer is acted on inside, before the card is let go, so a read arriving just
          // after an Allow finds the secret already remembered.
          asking = (async () => {
            const releaseSettings = (await sget('sidecar_settings')).sidecar_settings || {};
            const releaseSt = await KS.getState();
            const releaseAcct = releaseSt.accounts.find((a) => a.pubkey === activePubkey);
            let releasePeerNpub = null;
            if (params && params.pubkey) {
              try { releasePeerNpub = self.NostrTools.nip19.npubEncode(params.pubkey); } catch (_) {}
            }
            const decision = await openPrompt({
              host,
              hiddenTabId: origin && origin.inView === false && origin.tabId != null ? origin.tabId : null,
              method,
              // Never pass decrypted plaintext or ciphertext secret material to the card.
              params: params && params.pubkey ? { pubkey: params.pubkey } : {},
              peerNpub: releasePeerNpub,
              activePubkey,
              npub: self.NostrTools.nip19.npubEncode(activePubkey),
              accountName: (releaseAcct && releaseAcct.name) || '',
              accountPicture: (releaseAcct && releaseAcct.picture) || '',
              needUnlock: false,
              needApproval: true,
              sharedIdentity: false,
              relaxEligible: false,
              canKindGrant: false,
              kindDTag: null,
              sharedCount: 0,
              nudgeTrust: false,
              graduatedOffer: null,
              relaxHint: false,
              wrongAccountEscape: false,
              allAccounts: [],
              autoLockNever: resolveSettings(releaseSettings).autoLockMinutes === 0,
              destructive: null,
              suspicious: null,
              secretWarning: holder.own
                ? { direction: 'decrypt', kind: 'private-key', name: accountLabel(releaseSt.accounts, holder.own) }
                : walletHere ? { direction: 'read-wallet', kind: decryptedSecret.kind }
                    : { direction: 'read-secret', kind: decryptedSecret.kind, whose: decryptedSecret.kind === 'private-key' ? holder.whose : '' },
              level: await PERMS.getLevel(activePubkey, host),
              otherAccounts: null,
            }, originWindowId);
            if (decision.action === 'block') {
              await clearApproveCount(host, activePubkey);
              await PERMS.setLevel(activePubkey, host, 'blocked');
              await forgetSecretReleases(host, activePubkey);
            } else if (decision.action === 'once') {
              await rememberSecretRelease(host, activePubkey, releaseFp);
            }
            return decision;
          })();
          secretReleasesAsking.set(releaseKey, asking);
          const settle = () => { if (secretReleasesAsking.get(releaseKey) === asking) secretReleasesAsking.delete(releaseKey); };
          asking.then(settle, settle);
        }
      }
      if (asking) {
        const releaseDecision = await asking;
        if (releaseDecision.action === 'block') throw new Error('This site is now blocked');
        if (releaseDecision.action !== 'once') throw rejectionError(releaseDecision);
      }
    }
    // A secret the site just encrypted is one it already holds: reading it back later is
    // not asked about (see SECRET_RELEASE_KEY). That is this text alone: a trusted site
    // encrypts without a card, so it must not earn a read of anything it did not supply.
    const sealedSecretKind = SEAL_METHODS.has(method) && typeof result === 'string' && params &&
      typeof params.plaintext === 'string' ? POLICY.findEmbeddedSecret(params.plaintext) : null;
    if (sealedSecretKind) {
      try {
        await rememberSecretRelease(host, activePubkey, await secretFingerprint(host, activePubkey, params.plaintext));
      } catch (_) {}
    }
    // An app that encrypts something is usually about to ask us to sign the event
    // carrying it, a second later, and that second approval could only ever show the
    // ciphertext. Remember what we just sealed so the sign card can say what is inside.
    // See rememberSealed for why this is safe and why it forgets quickly.
    if (SEAL_METHODS.has(method) && typeof result === 'string') {
      const finalPeer = params && typeof params.pubkey === 'string'
        ? POLICY.normalizePubkeyHex(params.pubkey.trim())
        : '';
      rememberSealed(host, activePubkey, result, params && params.plaintext, !!finalPeer && finalPeer === activePubkey);
    }

    // The user approved this replaceable overwrite, so it becomes the new baseline —
    // otherwise a deliberate list cut would keep re-warning against the old size on
    // every subsequent edit. Recorded from the SIGNED event so created_at is the one
    // that actually went out. Best-effort: a bookkeeping failure must not fail a sign
    // that already succeeded.
    if (method === 'signEvent' && !isRelayAuth && result && BASELINE.isTracked(result.kind)) {
      try { await BASELINE.record(activePubkey, result, result.created_at || 0); } catch (_) {}
    }

    // A relay list signed in a client is the account's list from now on, so the next
    // getRelays() reports it. Recorded on signing, like the baseline above: the client
    // publishes it, and a list signed and then never sent is rare and self-correcting,
    // since the panel's next lookup overwrites this with what the relays hold.
    if (method === 'signEvent' && result && result.kind === 10002) await rememberSignedRelayList(result);

    // A zap request the user just authorized. Remember it so the payment that follows
    // can be recognized as that zap (see zap-requests.js). Best-effort, same as above.
    if (method === 'signEvent' && !isRelayAuth && result && result.kind === 9734) {
      try { await ZAPREQ.record(host, activePubkey, result); } catch (_) {}
    }

    // Pin this host to the account it just successfully used. Only an explicit
    // identity choice may MOVE an existing binding: a login (getPublicKey) or a
    // template that named its author (authorSwitched). A session-shaped request
    // that resolved against the old binding but completed after a re-login
    // (a pending approval, an in-flight batch of DM decrypts) must not write
    // the old account back over the new one. Following an honored author keeps
    // the site's implicit requests (nip04/nip44) on the identity the client
    // last exercised.
    // A confirmed default (no pick) may move the binding too. A picked account may
    // not: the pick is one-shot, and the binding stays with the identity the user
    // came in with.
    const mayAuthorize = method === 'getPublicKey' || needApproval || status === 'allow' || hostAuthorized;
    if (mayAuthorize) {
      if (method === 'getPublicKey' || authorSwitched || (sharedIdentity && !pickedSwitch) ||
          !(await getSiteAccount(host))) {
        // A re-login or a post as another account moves the binding, and ends the
        // site's 30-minute windows unless Settings keeps a timer for each account (see
        // COASTER_SET_ACTIVE). Not the window this very request just opened for the
        // account arriving: that one is the window the user just asked for.
        const prevBound = await getSiteAccount(host);
        await setSiteAccount(host, activePubkey);
        if (prevBound && prevBound !== activePubkey && relaxJustGrantedFor !== activePubkey &&
            !(await relaxPerAccount())) {
          await RELAX.revokeForHost(host); syncRelaxBadge();
        }
      }
      // Record every account that acts on a host, so a second one makes it "shared".
      await addAuthorizedAccount(host, activePubkey);
    }

    // The user just explicitly confirmed a low-stakes app-data sign — coalesce the
    // rest of the serial burst (same host/account/kind) for a short window so a
    // client's on-load sync doesn't fire a modal per subkey. Only on an explicit
    // confirm (needApproval), never extended by the coalesced signs themselves,
    // so exposure stays bounded.
    if (isContentSign && !sensitiveAppData && !hasSecurityWarning && signKind != null && COALESCE_KINDS.has(signKind) && needApproval && !coalesced) {
      grantContent(host, activePubkey, signKind);
    }

    // The event id, so an entry can be VERIFIED rather than merely believed.
    //
    // The log recorded that something was signed — host, kind, time — and never what.
    // "Trust them, but verify the last hundred" was exactly the thing it could not
    // support. The id is 32 bytes, it is the only field that makes an entry checkable
    // against a relay, and it carries no content, so it needs none of the decisions
    // that storing the event itself would (see #280).
    //
    // Only present for signEvent; getPublicKey and the encrypt/decrypt methods produce
    // no event and no id.
    logActivity({
      ts: Date.now(), host, method, kind: signKind, pubkey: activePubkey,
      id: result && typeof result.id === 'string' ? result.id : undefined,
    });

    sendResponse({ ok: true, result });
  } catch (e) {
    // `destructive` rides along when the wipe check refused an owner sign, so the
    // panel can name what would be lost instead of relaying a bare sentence and
    // asking the user to take it on faith.
    sendResponse({ ok: false, error: e.message, destructive: e.destructive || undefined });
  }
}
