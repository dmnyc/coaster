// The approval queue: one request on screen at a time, on the panel when it is open in the
// asking window and in a popup otherwise.
//
// Extracted from Sidecar's background.js, not rewritten. Its restart, expiry and
// acknowledgement rules each came from a real failure; change them there first.

// ============================================================================
// Approval / unlock prompt queue — an OBSERVABLE, no-loss request queue.
// ============================================================================
// Every request needing approval/unlock is registered synchronously (never lost
// behind an invisible promise chain), mirrored to chrome.storage.session (which
// survives service-worker eviction but clears on browser restart — exactly a
// request's max lifetime), and shown one-at-a-time by an idempotent head-pointer
// (driveDisplay) rather than a promise mutex. A never-resolving display can't
// wedge the queue: reverting a shown entry to `queued` on a panel-port blip just
// re-drives. The resolve callbacks (which fulfill the live page request) live in
// memory only; an entry whose callback is gone after an SW restart becomes a
// dismissible "interrupted" tombstone — never signable, never pretending to be.
//
// Entry: { id, host, method, kind, scope, data, ts, deadline,
//          state: 'queued'|'showing'|'interrupted', display: 'none'|'panel'|'popup' }
const queue = [];               // ordered, observable (in-memory; metadata mirrored to session)
const callbacks = new Map();    // id -> { resolve, settled }  (in-memory only; the live page channel)
let popupWindowId = null;       // the reusable prompt popup window
let panelPort = null;           // the side panel's long-lived port while it's open
let panelWindowId = null;       // the browser window the open panel lives in (window-correct routing)
let graceTimer = null;          // panel-disconnect grace before falling back to a popup
const REQUEST_TTL = 175000;     // < content.js's 180s page timeout, so we never surface a dead request
const TOMBSTONE_TTL = 600000;   // interrupted tombstones self-clear after 10 min
// How long the panel gets to confirm it actually PUT THE APPROVAL ON SCREEN.
//
// Only one entry may be 'showing' at a time — driveOnce returns early while one is —
// so an entry that is marked showing but never rendered blocks every later request
// silently: no prompt, no Activity entry, and the page waits out its own 180s timeout.
// The popup surface cannot do this because creating a window either works or throws;
// the panel surface was fire-and-forget, trusting a broadcast to be rendered.
//
// Generous, because it only has to cover a panel that is alive and busy — a panel that
// is gone fails panelServesWindow instead and never gets here.
const PANEL_ACK_MS = 1500;
const QUEUE_SESSION_KEY = 'sidecar_prompt_queue';
const QUEUE_KEEPALIVE_ALARM = 'coaster-queue-keepalive';

// ---- session mirror (metadata only — no callbacks, no signable material) ----
function qGet() {
  return new Promise((r) => chrome.storage.session.get(QUEUE_SESSION_KEY, (x) => r(x[QUEUE_SESSION_KEY])));
}
function sanitizeEntry(e) {
  return {
    id: e.id, host: e.host, method: e.method, kind: e.kind, scope: e.scope,
    ts: e.ts, deadline: e.deadline, state: e.state,
    accountName: e.data ? e.data.accountName : e.accountName,
  };
}
function qPersist() {
  chrome.storage.session.set({ [QUEUE_SESSION_KEY]: queue.map(sanitizeEntry) }, () => void chrome.runtime.lastError);
}
// A bare "queue changed" ping — the panel re-queries COASTER_GET_PENDING (pull
// model: the background is the single source of truth, no push/pull desync).
function broadcastQueue() {
  if (!panelPort) return;
  try { panelPort.postMessage({ type: 'COASTER_QUEUE_UPDATED' }); } catch (_) {}
}
function liveEntries() { return queue.filter((e) => e.state !== 'interrupted'); }

// A content sign (note/reaction/DM/profile/app-data — not relay auth) that can be
// batched. Apps like Primal fire a burst of these on load (e.g. several kind:30078
// app-data syncs); confirming each separately is pure nag and trains users to
// click through. We batch only entries that share host + signing account + KIND —
// same-kind means a site can't slip a different event type into a batch, and the
// card names the kind + count so the user sees exactly what they're approving.
function isBatchableEntry(e) {
  if (e.state === 'interrupted' || !e.data) return false;
  if (e.data.destructive || e.data.suspicious || e.data.secretWarning) return false;
  const m = e.method;
  const p = e.data.params;
  const ev = p && (p.event || p);
  const policy = globalThis.SidecarSigningPolicy;
  if (m === 'signEvent') {
    if (isNip42AuthEvent(ev)) return false;
    if (globalThis.SidecarBaseline.isTracked(e.kind)) return false;
    if (policy ? !policy.isBatchableKind(e.kind) : e.kind === 9734) return false;
    // Each is a login or an erasure whose meaning is in its tags, so each gets a card that says it.
    if (e.kind === 27235 || e.kind === 24242 || (policy && policy.isDeletionKind(e.kind))) return false;
    if (!ev || typeof ev.content !== 'string' || !ev.content.trim()) return false;
    if (policy && policy.isSensitiveAppDataEvent && policy.isSensitiveAppDataEvent(ev)) return false;
    if (policy && policy.checkSuspiciousSignEvent &&
        policy.checkSuspiciousSignEvent(ev, { activePubkey: e.data.activePubkey })) return false;
    return true;
  }
  if (m === 'nip04.encrypt' || m === 'nip44.encrypt') {
    const peer = p && typeof p.pubkey === 'string' ? p.pubkey.trim().toLowerCase() : '';
    const me = String(e.data.activePubkey || '').trim().toLowerCase();
    const isSelf = !!peer && !!me && peer === me;
    if (!isSelf && policy && policy.findEmbeddedSecret && policy.findEmbeddedSecret(p && p.plaintext)) {
      return false;
    }
    return true;
  }
  return false;
}
function batchKeyOf(e) {
  // Kind alone is not a kind for encrypts: nip04.encrypt and nip44.encrypt both carry
  // kind === null, and one click must never approve across two different methods (G2).
  // The method rides in the key for everything, which for signEvent is a no-op.
  return e.host + '|' + (e.data && e.data.activePubkey) + '|' + e.method + '|' + e.kind;
}

// What the panel needs to render ONE member of a batch: enough to describe what this
// particular click would sign or seal (M1). A batch card that previews only the head
// lets a site describe one note and get a second, unseen one signed by the same click.
function memberViewOf(e) {
  const p = e.data && e.data.params;
  const m = { id: e.id, method: e.method, kind: e.kind };
  if (e.method === 'signEvent') {
    const ev = p && (p.event || p);
    m.content = ev && typeof ev.content === 'string' ? ev.content : '';
    m.unreadable = !ev || ev.content == null;
    m.event = ev;
  } else {
    m.plaintext = p && typeof p.plaintext === 'string' ? p.plaintext : '';
    m.peer = p && p.pubkey;
    // Who it goes to: one press seals every message in the group, each perhaps to someone else.
    m.toSelf = !!m.peer && String(m.peer).toLowerCase() === String(e.data.activePubkey).toLowerCase();
    try { m.peerNpub = m.peer ? self.NostrTools.nip19.npubEncode(m.peer) : null; } catch (_) { m.peerNpub = null; }
  }
  return m;
}
function pendingView() {
  const head = queue.find((e) => e.state === 'showing' && e.display === 'panel') || null;
  // Group the head with other live queued entries sharing host+account+kind.
  let groupIds = head ? [head.id] : [];
  if (head && isBatchableEntry(head)) {
    const key = batchKeyOf(head);
    for (const e of queue) {
      if (e === head) continue;
      if (e.state === 'queued' && isBatchableEntry(e) && batchKeyOf(e) === key) groupIds.push(e.id);
    }
  }
  const inGroup = new Set(groupIds);
  // Every member of the offered batch, described well enough to be reviewed WITHOUT
  // opening anything (M1). Head included, in queue order, so the card lists exactly
  // what "Allow all (N)" will settle and nothing else can hide behind the head.
  const members = head && isBatchableEntry(head)
    ? queue.filter((e) => inGroup.has(e.id)).map(memberViewOf)
    : [];
  const waiting = queue.filter((e) => e.state !== 'interrupted' && e !== head && !inGroup.has(e.id))
    .map((e) => ({ id: e.id, host: e.host, method: e.method, kind: e.kind, accountName: e.data && e.data.accountName, ts: e.ts }));
  const interrupted = queue.filter((e) => e.state === 'interrupted')
    .map((e) => ({ id: e.id, host: e.host, method: e.method, kind: e.kind, ts: e.ts }));
  return {
    head: head ? { id: head.id, data: head.data, groupIds, members } : null,
    waiting, interrupted,
  };
}

// ---- keepalive (best-effort; correctness rests on the queue + reconcile) ----
let keepaliveOn = false;
// Payments in flight. An approved payment outlives the queue entry that authorized
// it: settleEntry() splices the entry and resolves the prompt, and only THEN does
// the NWC round trip begin. Without this counter, liveEntries() is already empty at
// that moment, so approving a payment cleared the keepalive alarm at exactly the
// instant the money was about to move — leaving the worker eligible for recycling
// during a wait that can run to the full 30s NWC timeout. See issue #138.
let payInFlight = 0;
// The queue alarm fires at most every 30s, which is a coin-flip against MV3's own
// ~30s idle timeout — fine for a prompt the user is looking at, not good enough to
// carry a payment. Touching a chrome API on a shorter cycle is the documented way to
// hold the worker up, so payments get a real heartbeat rather than a hopeful alarm.
let payHeartbeat = null;
function startPayHeartbeat() {
  if (payHeartbeat) return;
  payHeartbeat = setInterval(() => {
    try { chrome.runtime.getPlatformInfo(() => void chrome.runtime.lastError); } catch (_) {}
  }, 20000);
}
function stopPayHeartbeat() {
  if (!payHeartbeat) return;
  clearInterval(payHeartbeat);
  payHeartbeat = null;
}
function ensureKeepalive() {
  if (keepaliveOn) return;
  keepaliveOn = true;
  chrome.alarms.create(QUEUE_KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
}
function stopKeepaliveIfIdle() {
  if (liveEntries().length) return;
  if (payInFlight > 0) return; // never go idle with money in the air
  // Cleared even when this worker did not set it: the alarm outlives the worker that did.
  keepaliveOn = false;
  chrome.alarms.clear(QUEUE_KEEPALIVE_ALARM);
}

// ---- panel port lifecycle ----
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'sidepanel') return;
  panelPort = port;
  // Which window this panel lives in — a side panel is per-window, so a request
  // from a DIFFERENT window must not surface its approval here (see driveOnce).
  // The panel reports its window id right after connecting; seed it from the
  // port sender when Chrome provides one, else leave it unknown until the report.
  panelWindowId = (port.sender && port.sender.tab && port.sender.tab.windowId != null)
    ? port.sender.tab.windowId : null;
  clearTimeout(graceTimer);
  driveDisplay(); // re-surface anything waiting for a panel
  port.onMessage.addListener((msg) => {
    if (msg && msg.type === 'panelWindow' && typeof msg.windowId === 'number') {
      panelWindowId = msg.windowId;
      driveDisplay(); // window now known — re-evaluate a possibly wrong-window surface
    }
  });
  port.onDisconnect.addListener(() => {
    if (panelPort !== port) return;
    panelPort = null;
    panelWindowId = null;
    // Revert (do NOT reject) anything showing in the panel — Chrome recycles this
    // port ~every 5 min; auto-rejecting here is the classic silent event loss.
    // The callback stays live; a reconnect re-surfaces it, a real close falls back
    // to a popup after a short grace.
    for (const e of queue) {
      if (e.display === 'panel' && e.state === 'showing') { e.state = 'queued'; e.display = 'none'; }
    }
    qPersist();
    clearTimeout(graceTimer);
    graceTimer = setTimeout(() => { if (!panelPort) driveDisplay(); }, 1500);
  });
});

// A page RPC can wake a fresh worker before the open panel has reconnected its
// port. Give it a brief window before falling back to a popup.
function waitForPanelPort(ms) {
  if (panelPort) return Promise.resolve(panelPort);
  return new Promise((resolve) => {
    const deadline = Date.now() + ms;
    const tick = () => {
      if (panelPort || Date.now() >= deadline) return resolve(panelPort);
      setTimeout(tick, 40);
    };
    tick();
  });
}

// Dev-log view of the whole queue: what is in it, in order, and whether each entry could
// ever join a batch. Answers "did the requests pile up, or arrive one at a time?" without

// ---- T1: accept a request. Synchronous registration; never blocks. ----
// `askedAt` is when the page asked, for a request that waited its turn before it got here.
function openPrompt(data, originWindowId, askedAt) {
  // Security-flagged prompts and sensitive app-data (kind:30078 wallet/NWC) never
  // offer standing grants, relax shortcuts, or Trust nudges.
  if (data && (data.suspicious || data.secretWarning || data.sensitiveAppData)) {
    data.canKindGrant = false;
    data.graduatedOffer = null;
    data.relaxHint = false;
    if (data.suspicious || data.secretWarning) data.nudgeTrust = false;
  }
  // Fast path: the keystore may have unlocked via an earlier approval. Collapse a
  // now-redundant pure-unlock request without queuing anything.
  if (data && data.needUnlock && !KS.isLocked()) {
    data.needUnlock = false;
    if (!data.needApproval) return Promise.resolve({ action: 'once' });
  }
  return new Promise((resolve) => {
    const id = 'p_' + Date.now() + '_' + Math.random().toString(36).slice(2);
    const now = Date.now();
    const ev = data.method === 'signEvent' ? (data.params && (data.params.event || data.params)) : null;
    queue.push({
      id, host: data.host, method: data.method, scope: data.scope || 'nostr',
      kind: ev ? ev.kind : null, data, ts: now, deadline: (askedAt || now) + REQUEST_TTL,
      state: 'queued', display: 'none',
      // The window the requesting page lives in, so the approval surfaces on the
      // window the user is actually looking at (see driveOnce). undefined ⇒ unknown.
      originWindowId: originWindowId != null ? originWindowId : undefined,
    });
    callbacks.set(id, { resolve, settled: false });
    // Take the card away the moment its time is up. The keepalive alarm is the fallback.
    setTimeout(driveDisplay, Math.max(0, (askedAt || now) + REQUEST_TTL - now) + 50);
    ensureKeepalive();
    qPersist();
    broadcastQueue();
    driveDisplay();
  });
}

// ---- popup window helpers ----
const POPUP_W = 440, POPUP_H = 700;
function closePopupWindow() {
  if (popupWindowId == null) return;
  const wid = popupWindowId;
  popupWindowId = null;
  chrome.windows.remove(wid).catch(() => {});
}
// Where to center the prompt popup: over the window the requesting page lives in
// (originWindowId), so it never opens on a window/monitor the user isn't looking
// at. Falls back to the last-focused window when the origin is unknown, and to
// Chrome's default placement when even that has no usable bounds.
function popupPlacement(originWindowId) {
  return new Promise((resolve) => {
    const place = (win) => {
      if (chrome.runtime.lastError || !win || win.left == null || win.width == null) return resolve({});
      resolve({
        left: Math.round(win.left + (win.width - POPUP_W) / 2),
        top: win.top != null && win.height != null ? Math.round(win.top + (win.height - POPUP_H) / 3) : undefined,
      });
    };
    if (originWindowId != null) {
      // Resolve against the origin window; if it's gone, fall back to current.
      chrome.windows.get(originWindowId, (win) => {
        if (chrome.runtime.lastError || !win) chrome.windows.getCurrent(place);
        else place(win);
      });
    } else {
      chrome.windows.getCurrent(place);
    }
  });
}
function createPopup(url, originWindowId) {
  return new Promise((resolve) => {
    popupPlacement(originWindowId).then(({ left, top }) => {
      const open = (at, then) => chrome.windows.create({ url, type: 'popup', width: POPUP_W, height: POPUP_H, ...at, focused: true }, (win) => {
        void chrome.runtime.lastError;
        then(win);
      });
      const done = (win) => { popupWindowId = win ? win.id : null; resolve(); };
      // Chrome refuses a place that is mostly off the screen, as when the page's window hangs off
      // an edge. Then let it choose the place: a card nobody sees cannot be answered.
      open({ left, top }, (win) => (win ? done(win) : open({}, done)));
    });
  });
}
function navigatePopup(url, originWindowId) {
  return new Promise((resolve) => {
    chrome.windows.get(popupWindowId, { populate: true }, (win) => {
      const tab = win && win.tabs && win.tabs[0];
      if (chrome.runtime.lastError || !tab) return resolve(false);
      chrome.tabs.update(tab.id, { url });
      // Reposition over the origin window too — the reused popup may have been
      // created over a different window than this request came from.
      popupPlacement(originWindowId).then(({ left, top }) => {
        const upd = { focused: true };
        if (left != null) upd.left = left;
        if (top != null) upd.top = top;
        chrome.windows.update(popupWindowId, upd, () => {
          // Refused for its place, as in createPopup: still bring it to the front.
          if (chrome.runtime.lastError) chrome.windows.update(popupWindowId, { focused: true }, () => void chrome.runtime.lastError);
          resolve(true);
        });
      });
    });
  });
}
// Use the panel only when we're NOT confident it's in a different window than
// the request came from. Unknowns default to "yes" so the panel-first behavior
// is preserved for the common single-window case; we divert to a popup only on a
// definite window mismatch.
//
// That optimism used to be load-bearing: guessing wrong meant the entry sat 'showing'
// on a panel that never rendered it, and the queue stopped draining. It is now merely
// a preference — the PANEL_ACK_MS deadline takes the entry back and re-routes it to a
// popup when the panel does not confirm. So a wrong guess costs a second and a half,
// not every subsequent signature.
function panelServesWindow(originWindowId) {
  if (!panelPort) return false;
  if (originWindowId == null || panelWindowId == null) return true;
  return panelWindowId === originWindowId;
}

// What a page hears when its request ends without a yes. A request nobody answered in time
// is not one the user turned down: saying "You rejected this request" for it told a site,
// and anyone reading its console, that a card left open over a coffee had been refused.
// English, like every error a page receives (apps match on them).
function rejectionError(decision) {
  return new Error(decision && decision.reason === 'timeout'
    ? 'The request timed out waiting for approval in Coaster'
    : 'You rejected this request');
}

// ---- T6: expire a request past its deadline (or drop a stale tombstone) ----
function expireEntry(id, reason) {
  const i = queue.findIndex((e) => e.id === id);
  if (i >= 0) queue.splice(i, 1);
  const cb = callbacks.get(id);
  callbacks.delete(id);
  if (cb && !cb.settled) { cb.settled = true; cb.resolve({ action: 'reject', reason: reason || 'expired' }); }
}

// ---- head-pointer: idempotent, re-entrant, self-healing ----
let driving = false;
let driveAgain = false;
async function driveDisplay() {
  if (driving) { driveAgain = true; return; }
  driving = true;
  try {
    do { driveAgain = false; await driveOnce(); } while (driveAgain);
  } finally { driving = false; }
}
async function driveOnce() {
  const now = Date.now();
  // Sweep expired live requests and stale tombstones.
  for (const e of [...queue]) {
    if (e.state === 'interrupted') { if (now - e.ts > TOMBSTONE_TTL) expireEntry(e.id); }
    else if (now > e.deadline) expireEntry(e.id, 'timeout');
  }

  // If something's already showing on a valid surface, we're done — unless the
  // surface no longer fits: the panel closed (or turned out to be in a different
  // window than the request), or a popup can now hand off to a same-window panel.
  const showing = queue.find((e) => e.state === 'showing');
  if (showing) {
    if (showing.display === 'panel' && !panelServesWindow(showing.originWindowId)) {
      // Panel gone, or we've since learned it's in the wrong window — pull it
      // back and let the popup path (below) take over on the right window.
      showing.state = 'queued'; showing.display = 'none';
    } else if (
      showing.display === 'popup' &&
      // NOT one the panel already failed to render. The head-picking below sends a
      // panelFailed entry straight back to a popup, so handing it to the panel here
      // means it bounces: popup opens, this branch takes it back, the popup opens
      // again — forever, with the page's promise never settling and a window
      // flickering. That is the shape of "waiting for something that never finishes".
      !showing.panelFailed &&
      panelServesWindow(showing.originWindowId)
    ) {
      showing.state = 'queued'; showing.display = 'none'; // revert BEFORE closing so onRemoved won't reject it
      closePopupWindow();
    } else if (
      showing.display === 'panel' &&
      !showing.acked &&
      showing.shownAt != null &&
      now - showing.shownAt > PANEL_ACK_MS
    ) {
      // The panel was handed this and never confirmed it rendered. Take it back and
      // let the popup path below have it — a surface whose success we can observe.
      // Without this the entry stays 'showing' forever and the queue never drains.
      showing.state = 'queued';
      showing.display = 'none';
      showing.panelFailed = true; // don't hand it back to the panel and loop
    } else { return; }
  }

  // Pick the oldest live queued entry with a still-live callback.
  const head = queue.find((e) => e.state === 'queued' && callbacks.has(e.id) && !callbacks.get(e.id).settled);
  if (!head) {
    if (popupWindowId != null) closePopupWindow();
    qPersist(); broadcastQueue(); stopKeepaliveIfIdle();
    return;
  }

  // Re-collapse a now-redundant unlock (keystore may have unlocked while queued).
  if (head.data.needUnlock && !KS.isLocked()) {
    head.data.needUnlock = false;
    if (!head.data.needApproval) { settlePrompt(head.id, 'once'); driveAgain = true; return; }
  }

  // Re-collapse a now-redundant approval: a relax window may have opened for
  // this host+account (via another queued request settling 'relax') while this
  // one was still waiting its turn — see the relaxEligible comment in
  // handleNostrRpc for why the check has to be repeated here rather than once
  // up front. Never short-circuits a still-needed unlock.
  if (head.data.needApproval && !head.data.needUnlock && head.data.relaxEligible &&
      !head.data.destructive && !head.data.suspicious && !head.data.secretWarning &&
      (await RELAX.has(head.host, head.data.activePubkey))) {
    settlePrompt(head.id, 'once', { uncounted: true }); // never shown, so never an approval to count
    driveAgain = true;
    return;
  }

  // Choose a surface. Prefer the panel — but only when it isn't in a different
  // window than the page that made the request; briefly wait for a reconnecting
  // panel before falling back to a popup positioned over the origin window.
  const origin = head.originWindowId;
  if (!panelPort) await waitForPanelPort(600);
  if (panelServesWindow(origin) && !head.panelFailed) {
    head.state = 'showing'; head.display = 'panel';
    head.shownAt = Date.now();
    head.acked = false; // set by COASTER_APPROVAL_SHOWN when the panel renders it
    qPersist(); broadcastQueue();
    // Nothing else would re-enter driveOnce if the panel stays silent, so the
    // deadline has to schedule its own wake-up.
    setTimeout(() => { driveDisplay(); }, PANEL_ACK_MS + 50);
  } else {
    head.state = 'showing'; head.display = 'popup';
    qPersist();
    const url = chrome.runtime.getURL('prompt.html?id=' + head.id);
    if (popupWindowId != null) { if (!(await navigatePopup(url, origin))) { popupWindowId = null; await createPopup(url, origin); } }
    else await createPopup(url, origin);
    broadcastQueue();
  }
}

// ---- T5: user closed the popup without deciding = reject that one entry ----
chrome.windows.onRemoved.addListener((windowId) => {
  if (windowId !== popupWindowId) return;
  popupWindowId = null;
  const e = queue.find((x) => x.display === 'popup' && x.state === 'showing');
  if (e) settlePrompt(e.id, 'reject');
  else driveDisplay();
});

// ---- T3: resolve a request by explicit decision ----

// Whether the card's "Always sign" (the graduated row) came back pressed. settlePrompt
// resolves with Object.assign({ action }, extra), so the card's flags sit ON the decision
// (decision.budgetSats, decision.payFromPubkey and the rest). The first cut of this read
// decision.extra.alwaysKind, which never exists, so a ticked box was ignored on every
// card and no grant was ever saved. Only 'once' carries it; 'trust' chose a broader tier.
function kindGrantWanted(decision) {
  return !!decision && decision.action === 'once' && decision.alwaysKind === true;
}

const APPROVALS = new Set(['once', 'trust', 'relax', 'budget']);
function settlePrompt(id, action, extra) {
  const cb = callbacks.get(id);
  if (!cb || cb.settled) return; // the `settled` guard makes any double-result a no-op → can't double-sign
  // A yes after the deadline is no yes: the page has been told it timed out, may have asked
  // again, and would be signed for or paid from twice.
  if (APPROVALS.has(action)) {
    const late = queue.find((e) => e.id === id);
    if (late && Date.now() > late.deadline) { expireEntry(id, 'timeout'); qPersist(); broadcastQueue(); stopKeepaliveIfIdle(); driveDisplay(); return; }
  }
  const entry = queue.find((e) => e.id === id); // capture before splicing, for decrypt coalescing
  cb.settled = true;
  callbacks.delete(id);
  const i = queue.findIndex((e) => e.id === id);
  if (i >= 0) queue.splice(i, 1);
  qPersist();
  cb.resolve(Object.assign({ action }, extra || {}));

  // Decrypt-burst coalescing: one decision on the first decrypt covers the whole
  // same-host, same-account burst (see grantDecrypt). Skip when this settle is
  // itself a coalesced sibling, a self-decrypt (params.pubkey === activePubkey),
  // or a post-decrypt secret confirmation, so reading DMs never opens a window for
  // silently self-decrypting stored wallet/signer secrets.
  if (entry && entry.data && DECRYPT_METHODS.has(entry.method) && !(extra && extra.coalesced) && !entry.data.secretWarning) {
    const { host, activePubkey, params } = entry.data;
    const peer = params && typeof params.pubkey === 'string' ? params.pubkey.trim().toLowerCase() : '';
    const isSelf = !!peer && !!activePubkey && peer === String(activePubkey).trim().toLowerCase();
    if (host && activePubkey && !isSelf) {
      if (action === 'reject') {
        flushDecryptSiblings(host, activePubkey, 'reject');
      } else if (action === 'once' || action === 'trust') {
        grantDecrypt(host, activePubkey);
        flushDecryptSiblings(host, activePubkey, 'once');
      }
    }
  }

  // Login-burst coalescing: one decision on the first getPublicKey covers the rest of that
  // host + account's backlog (see grantPubkey). A coalesced sibling never re-triggers it.
  if (entry && entry.data && entry.method === 'getPublicKey' && !(extra && extra.coalesced)) {
    const { host, activePubkey } = entry.data;
    if (host && activePubkey) {
      if (action === 'reject') {
        flushPubkeySiblings(host, activePubkey, 'reject');
      } else if (action === 'once' || action === 'trust') {
        // The account picked in the switcher rides with the approval, but only if the card
        // offered it: the window follows the account that ends up answering.
        const picked = extra && extra.switchToPubkey;
        const offered = picked && Array.isArray(entry.data.otherAccounts) &&
          entry.data.otherAccounts.some((a) => a.pubkey === picked);
        grantPubkey(host, offered ? picked : activePubkey);
        flushPubkeySiblings(host, activePubkey, 'once', offered ? { switchToPubkey: picked } : undefined);
      }
    }
  }

  broadcastQueue();
  stopKeepaliveIfIdle();
  driveDisplay();
}

// ---- T7: on SW startup, rebuild the queue as interrupted tombstones ----
// Their callbacks (and the page channels) are gone, so they can never sign — the
// pages already failed via content.js's lastError/180s. Surface them honestly.
async function reconcileQueue() {
  const saved = await qGet();
  if (!Array.isArray(saved) || !saved.length) return;
  const now = Date.now();
  let added = false;
  for (const m of saved) {
    if (callbacks.has(m.id) || queue.some((e) => e.id === m.id)) continue;
    if (now - m.ts > TOMBSTONE_TTL) continue;
    queue.push({ id: m.id, host: m.host, method: m.method, kind: m.kind, scope: m.scope,
      accountName: m.accountName, data: null, ts: m.ts, deadline: m.deadline,
      state: 'interrupted', display: 'none' });
    added = true;
  }
  if (added) { qPersist(); broadcastQueue(); }
}
reconcileQueue();
