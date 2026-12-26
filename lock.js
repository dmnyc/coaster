// Locking: the PIN and its throttle, the idle timer, and the auto-sign badge.
//
// Extracted from Sidecar's background.js, not rewritten.

// ---- unlock throttle + auto-wipe guard ----
// Persisted (survives service-worker death / browser restart), so an attacker
// can't reset the counter by killing the worker. After MAX_UNLOCK_FAILS
// consecutive bad PINs the keystore self-erases (Passport-style), with an
// escalating delay between tries so a genuine user can't blow through the budget
// by accident and offline brute force stays infeasible. Reset on any success.
const MAX_UNLOCK_FAILS = 21;
function unlockDelayMs(fails) {
  if (fails < 10) return 0;                    // first 10 tries: no wait (generous typo grace)
  return Math.min(60000, (fails - 9) * 5000);  // then 5s, 10s, … capped at 60s
}
async function loadUnlockGuard() {
  const g = (await sget('sidecar_unlock_guard')).sidecar_unlock_guard;
  return g && typeof g.fails === 'number' ? g : { fails: 0, lastAt: 0 };
}
const saveUnlockGuard = (g) => sset({ sidecar_unlock_guard: g });
const clearUnlockGuard = () => new Promise((res) => chrome.storage.local.remove('sidecar_unlock_guard', res));

// A card queued while the keystore was unlocked carries no PIN field, and the idle
// auto-lock can fire while it sits unanswered — reading the page is not "activity" as
// bumpAutoLock counts it. Approved as-is, the request walks to the sign and dies on
// requireUnlocked(): the page hears "Keystore is locked", nothing signs, and the only
// way out is detouring into the panel. The card is the better place to ask. Marking
// every pending entry that now needs an unlock re-renders the showing one with its PIN
// field (the panel re-renders on the broadcast; the popup listens for the lock), so the
// approval unlocks inline — the same card a request gets that arrived while already
// locked. getPublicKey and getRelays need no key material, so those cards stay
// PIN-less; a payment gates on the lock in its own path, so webln entries are marked.
function markPendingUnlocks() {
  let touched = false;
  for (const e of queue) {
    if (!e.data || e.data.needUnlock) continue;
    if (e.scope !== 'webln' && !SIGNER.needsPrivateKey(e.method)) continue;
    e.data.needUnlock = true;
    touched = true;
  }
  if (touched) { qPersist(); broadcastQueue(); }
}

async function lockKeystore(auto = false) {
  await KS.lock();
  SIGNER.clearCache();
  markPendingUnlocks();
  closeWalletClient();
  rizfulIssued = null;
  // Plaintext previews of sealed DMs and short-lived in-memory coalesce grants must
  // never survive a lock (even if the service worker stays warm across re-unlock).
  if (typeof sealedText !== 'undefined') sealedText.clear();
  if (typeof SEAL_SWEEP_ALARM !== 'undefined') chrome.alarms.clear(SEAL_SWEEP_ALARM);
  if (typeof contentGrants !== 'undefined') contentGrants.clear();
  if (typeof decryptGrants !== 'undefined') decryptGrants.clear();
  if (typeof pubkeyGrants !== 'undefined') pubkeyGrants.clear();
  chrome.alarms.clear(AUTO_LOCK_ALARM);
  chrome.storage.session.remove(AWAY_SINCE_KEY, () => void chrome.runtime.lastError);
  // Written before the 'locked' event below, so a panel that reacts to it finds the reason.
  await chrome.storage.session.set({ [LOCK_REASON_KEY]: auto ? 'auto' : 'manual' }).catch(() => {});
  // A lock ends any active relax window: the keys are gone, so auto-approving
  // signs makes no sense, and idle auto-lock is exactly the "walked away" case
  // where a lingering auto-sign shouldn't survive.
  RELAX.revokeAll().then(syncRelaxBadge);
  // Same reasoning for pending zap requests: they authorize a payment to go out with
  // no prompt, so a locked keystore must not leave any of them spendable.
  ZAPREQ.clear().catch(() => {});
  // And the WebLN read grants: they are consent to query the wallet, which only
  // means anything while unlocked. Clearing them means the next balance read
  // after a re-unlock asks again.
  chrome.storage.session.remove(WEBLN_READ_GRANT_KEY, () => void chrome.runtime.lastError);
  // Tell any open panel/popup to drop to the unlock screen immediately — otherwise
  // it keeps showing whatever was open (e.g. the composer) and only discovers the
  // lock on its next action, which then fails with a "locked" error. `auto` marks an
  // idle-timeout lock (vs. manual lock / wipe / reset, which show their own message)
  // so the panel can toast why it suddenly jumped to the unlock screen.
  chrome.runtime.sendMessage({ type: 'COASTER_EVENT', event: 'locked', auto }).catch(() => {});
}

function bumpAutoLock() {
  sget('sidecar_settings').then(({ sidecar_settings }) => {
    const minutes = resolveSettings(sidecar_settings).autoLockMinutes;
    if (minutes > 0 && !KS.isLocked()) {
      chrome.alarms.create(AUTO_LOCK_ALARM, { delayInMinutes: minutes });
      setIdleDetection(minutes);
      // Using Coaster means you are here: any away time recorded before now is over. Unless it
      // was already the whole setting, which is left for the check about to run to lock on.
      awayTooLong(minutes).then((over) => {
        if (!over) chrome.storage.session.remove(AWAY_SINCE_KEY, () => void chrome.runtime.lastError);
      }).catch(() => {});
    }
  });
}

// The idle auto-lock measures time away from the computer, not time since Coaster last
// signed: someone reading in a client for half an hour signs nothing and is still at the
// keyboard. chrome.idle reports the system's own input idle time. The alarm above still
// fires the setting's minutes after Coaster's last use; it then asks how long the computer
// has been idle, locks if that is the whole setting, and otherwise checks again later.
// The idle and screen-lock events below record when you went away and lock without
// waiting for Coaster's alarm when they can.
//
// Chrome answers idle questions only up to 4 hours (it clamps the interval), so for the 8-
// and 24-hour settings “idle for 4 hours” is where the away time starts counting, and the
// lock comes when the full setting has passed since then. A locked screen counts as away
// from the moment it locked. Where chrome.idle is missing or fails, the state reads as
// idle for the whole setting, which is the old rule: lock when the alarm fires.
const IDLE_RECHECK_MINUTES = 1;
const IDLE_MAX_SECONDS = 4 * 60 * 60;
const AWAY_SINCE_KEY = 'sidecar_away_since';
// WHY the keystore last locked, for the lock screen: 'manual' (the lock button) or 'auto' (the
// idle timer). Session storage is cleared when the browser closes, so an empty slot on a
// locked panel is how the lock screen knows the browser closed.
const LOCK_REASON_KEY = 'sidecar_lock_reason';
// The version an update brought, kept until the next unlock. An update empties session storage too.
const UPDATED_KEY = 'unlockAfterUpdate';
// Part by part, so that 1.10.0 is newer than 1.9.1.
function isNewer(a, b) {
  const [x, y] = [a, b].map((v) => String(v || '0').split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
function unlocked() {
  bumpAutoLock();
  chrome.storage.local.remove(UPDATED_KEY).catch(() => {});
  announce('unlocked');
}
function idleSeconds(minutes) { return Math.min(IDLE_MAX_SECONDS, Math.max(15, Math.round(minutes * 60))); }
function setIdleDetection(minutes) {
  try {
    if (chrome.idle && typeof chrome.idle.setDetectionInterval === 'function') {
      chrome.idle.setDetectionInterval(idleSeconds(minutes));
    }
  } catch (_) { /* no idle events: the alarm still locks */ }
}
function systemIdleState(minutes) {
  return new Promise((resolve) => {
    try {
      if (!chrome.idle || typeof chrome.idle.queryState !== 'function') return resolve(null);
      chrome.idle.queryState(idleSeconds(minutes), (state) => {
        resolve(chrome.runtime.lastError || !state ? null : state);
      });
    } catch (_) { resolve(null); }
  });
}
// Whether the away time on record is already the whole setting. A computer that slept through
// the lock time says “active” on the key press that wakes it, before any timer has run, so
// coming back is not by itself a reason to forget how long you were gone.
async function awayTooLong(minutes, now = Date.now()) {
  const since = (await sgetSession(AWAY_SINCE_KEY))[AWAY_SINCE_KEY];
  return typeof since === 'number' && now - since >= minutes * 60000;
}
// state: 'active' | 'idle' | 'locked', or null when chrome.idle could not say.
async function checkAutoLock(minutes, state, now = Date.now()) {
  if (state === 'active') {
    if (await awayTooLong(minutes, now)) { lockKeystore(true); return; }
    await chrome.storage.session.remove(AWAY_SINCE_KEY);
    chrome.alarms.create(AUTO_LOCK_ALARM, { delayInMinutes: IDLE_RECHECK_MINUTES });
    setIdleDetection(minutes);
    return;
  }
  if (state === null) { lockKeystore(true); return; }
  const stored = (await sgetSession(AWAY_SINCE_KEY))[AWAY_SINCE_KEY];
  // 'idle' means no input for idleSeconds(minutes), so you left at least that long ago.
  const away = Math.min(
    typeof stored === 'number' ? stored : now,
    state === 'idle' ? now - idleSeconds(minutes) * 1000 : now,
  );
  const left = away + minutes * 60000 - now;
  if (left <= 0) { lockKeystore(true); return; }
  await ssetSession({ [AWAY_SINCE_KEY]: away });
  chrome.alarms.create(AUTO_LOCK_ALARM, { delayInMinutes: Math.max(IDLE_RECHECK_MINUTES, left / 60000) });
}
async function onAutoLockAlarm(alarm) {
  // Re-check the live setting at fire time: an alarm armed under an older
  // choice (before the user switched to Never) must not lock.
  const { sidecar_settings } = await sget('sidecar_settings');
  const minutes = resolveSettings(sidecar_settings).autoLockMinutes;
  if (!(minutes > 0)) return;
  // An alarm this late means the computer was asleep. With no screen lock first there is no away
  // time on record, but it was away for at least as long as the alarm is late.
  if (alarm && Date.now() - alarm.scheduledTime >= minutes * 60000) { lockKeystore(true); return; }
  await checkAutoLock(minutes, await systemIdleState(minutes));
}
// 'idle' arrives once the computer has had no input for the detection interval, which
// bumpAutoLock sets to the auto-lock time (at most 4 hours); 'locked' when the screen
// locks. "When browser closes" (0) is left alone: it never locked on a timer.
async function onSystemIdleState(state) {
  if (state !== 'idle' && state !== 'locked' && state !== 'active') return;
  await KS.ensureLoaded(); // the event may be what woke this worker
  if (KS.isLocked()) return;
  const { sidecar_settings } = await sget('sidecar_settings');
  const minutes = resolveSettings(sidecar_settings).autoLockMinutes;
  if (!(minutes > 0)) return;
  if (state === 'active') {
    if (await awayTooLong(minutes)) { lockKeystore(true); return; }
    await chrome.storage.session.remove(AWAY_SINCE_KEY);
    return;
  }
  await checkAutoLock(minutes, state);
}
if (chrome.idle && chrome.idle.onStateChanged) {
  chrome.idle.onStateChanged.addListener((state) => { onSystemIdleState(state).catch(() => {}); });
}

// Reflect an active relax window on the toolbar icon badge (remaining minutes),
// so auto-sign is visible EVEN WHEN THE SIDE PANEL IS CLOSED — the panel's
// bottom bar is the detailed view; the badge is the always-on "something's
// active" signal, and clicking the icon opens the panel to that bar. A 1-min
// alarm ticks the countdown down; both clear when no window is live.
const RELAX_BADGE_ALARM = 'coaster-relax-badge';
// Settings → Auto-sign with multiple accounts → "Keep a 30-minute timer for each account". Off by default: one
// account signs without asking at a time.
async function relaxPerAccount() {
  return ((await sget('sidecar_settings')).sidecar_settings || {}).relaxPerAccount === true;
}

// Switching ends the 30-minute windows, wherever it is done from: with two accounts able to sign
// without asking, a mix-up goes out under the wrong name and nobody is asked.
async function switchActive(pubkey) {
  const before = await KS.getActivePubkey();
  const state = await KS.setActive(pubkey);
  if (before && before !== pubkey) await RELAX.revokeAll();
  syncRelaxBadge();
  return state;
}

function syncRelaxBadge() {
  RELAX.active().then(async (grants) => {
    chrome.runtime.sendMessage({ type: 'COASTER_EVENT', event: 'relaxChanged' }).catch(() => {});
    if (grants && grants.length) {
      // The window the panel's bar shows: the active account's, else the one that lapses
      // next (active() sorts soonest-first).
      const shown = RELAX.shownFor(grants, await KS.getActivePubkey().catch(() => null));
      const mins = Math.max(0, Math.round((shown.expiresAt - Date.now()) / 60000));
      chrome.action.setBadgeText({ text: String(mins) });
      chrome.action.setBadgeBackgroundColor({ color: '#ea772f' });
      if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ color: '#18181b' });
      chrome.alarms.create(RELAX_BADGE_ALARM, { periodInMinutes: 1 });
    } else {
      chrome.action.setBadgeText({ text: '' });
      chrome.alarms.clear(RELAX_BADGE_ALARM);
    }
  }).catch(() => {});
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AUTO_LOCK_ALARM) {
    onAutoLockAlarm(alarm).catch(() => {});
  }
  // A relax window expired — RELAX.onAlarm drops the grant and returns true.
  // Alarms persist across a service-worker restart, so this fires even if the
  // worker idled for the whole window.
  else if (RELAX.onAlarm(alarm.name)) {
    syncRelaxBadge(); // a window expired — drop the badge
  }
  // Tick the toolbar countdown down each minute while a window is active.
  else if (alarm.name === RELAX_BADGE_ALARM) syncRelaxBadge();
  // Best-effort heartbeat while the approval queue is non-empty: sweeps expired
  // requests and re-drives the display so nothing stalls if the SW was napping.
  else if (alarm.name === QUEUE_KEEPALIVE_ALARM) { driveDisplay(); stopKeepaliveIfIdle(); }
  // Time-based expiry for remembered seal plaintexts while the worker stays warm.
  // The map dies with the worker; when it is gone the alarm has nothing left to sweep
  // and retires itself instead of ticking forever.
  else if (alarm.name === SEAL_SWEEP_ALARM) {
    sweepSealed();
    if (!sealedText.size) chrome.alarms.clear(SEAL_SWEEP_ALARM);
  }
});
// ---- step-up PIN gate (reveal nsec/NWC, PIN-confirmed owner ops, change PIN) ----
// The PIN is the keystore's ONE credential, so two rules follow:
//   1. A correct PIN is never refused just because auto-lock fired while a modal
//      was open (the panel can be a beat behind the background's lock state).
//      If the keystore is locked, a verified PIN unlocks it and the operation
//      proceeds — exactly as if it had been typed on the unlock screen. The old
//      behavior ("Keystore is locked" thrown at a correct PIN) forced a manual
//      lock/unlock round trip.
//   2. A wrong PIN here costs the same as a wrong PIN on the unlock screen.
//      Step-up attempts share the persisted unlock guard (escalating delays,
//      self-wipe on the 21st strike) — otherwise VERIFY_PIN / reveal / change-PIN
//      would be unthrottled oracles for brute-forcing the very PIN that guard
//      protects.
// guardPinAttempt wraps any PIN-checking `attempt` (which must throw
// /incorrect .*pin/i on a bad PIN) in that shared accounting. Throws
// human-readable errors — the step-up modals display e.message as-is.
async function guardPinAttempt(attempt) {
  const guard = await loadUnlockGuard();
  const waitMs = unlockDelayMs(guard.fails) - (Date.now() - guard.lastAt);
  if (waitMs > 0) throw Object.assign(new Error('Too many attempts — try again in ' + Math.ceil(waitMs / 1000) + 's'), { errorKey: 'pin-cooldown', errorParams: { seconds: Math.ceil(waitMs / 1000) } });
  let result;
  try {
    result = await attempt();
  } catch (e) {
    if (!/incorrect (current )?pin/i.test(e.message || '')) throw e; // not a PIN verdict (e.g. not initialized)
    const fails = guard.fails + 1;
    if (fails >= MAX_UNLOCK_FAILS) {
      // Final strike: same erase as the unlock screen (in-memory + all persisted data).
      await lockKeystore();
      await new Promise((res) => chrome.storage.local.clear(() => res()));
      throw new Error('Too many failed attempts — Coaster has been erased');
    }
    await saveUnlockGuard({ fails, lastAt: Date.now() });
    const remaining = MAX_UNLOCK_FAILS - fails;
    if (remaining <= 5) {
      throw Object.assign(new Error(e.message + ' — ' + remaining + (remaining === 1 ? ' attempt' : ' attempts') + ' left before Coaster erases itself'), { errorKey: 'pin-remaining', errorParams: { count: remaining } });
    }
    throw e;
  }
  await clearUnlockGuard();
  return result;
}
async function stepUpPin(pin) {
  if (typeof pin !== 'string' || !pin) throw new Error('PIN required');
  await guardPinAttempt(async () => {
    if (KS.isLocked()) {
      await KS.unlock(pin); // throws 'Incorrect PIN' on a bad one
      await chrome.storage.session.remove(AWAY_SINCE_KEY); // you are here: nothing older counts
      bumpAutoLock();
    } else if (!(await KS.verifyPin(pin))) {
      throw new Error('Incorrect PIN');
    }
  });
}
