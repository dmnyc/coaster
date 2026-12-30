// What the panel and the approval popup may ask for. One entry per message, and only from our
// own pages: background.js checks the sender before anything here runs.

// Accounts made here whose key has never been copied or downloaded: this browser has the only one.
const UNSAVED_KEYS = 'coaster_unsaved_keys';
const unsavedKeys = async () => (await sget(UNSAVED_KEYS))[UNSAVED_KEYS] || [];
async function keysSaved(pubkeys) {
  const left = (await unsavedKeys()).filter((pk) => !(pubkeys || []).includes(pk));
  await sset({ [UNSAVED_KEYS]: left });
  return left;
}

// With what a large payment is, so that the Send card and the approvals go by one number.
const panelSettings = (stored) => ({ ...resolveSettings(stored), largeSendSats: largeSendLimit(stored) });

// The accounts, and whether the active one has a wallet, so its row is there from the first paint.
async function panelState(state) {
  return { ...state, hasWallet: await KS.hasNwc(state.activePubkey).catch(() => false) };
}

const CONTROL = {
  // ---- state, PIN, lock ----
  COASTER_GET_STATE: async () => panelState(await KS.getState()),
  COASTER_ACTIVITY_PING: () => { bumpAutoLock(); return true; },
  async COASTER_INIT({ pin }) {
    const state = await KS.initialize(pin);
    bumpAutoLock();
    return state;
  },
  // Resolves with a status and never rejects for a wrong PIN:
  //   ok | bad { remaining, nextWaitMs } | throttled { waitMs, remaining } | wiped | error
  async COASTER_UNLOCK({ pin }) {
    const guard = await loadUnlockGuard();
    const waitMs = unlockDelayMs(guard.fails) - (Date.now() - guard.lastAt);
    if (waitMs > 0) return { status: 'throttled', waitMs, remaining: MAX_UNLOCK_FAILS - guard.fails };
    try {
      const state = await KS.unlock(pin);
      await chrome.storage.session.remove(AWAY_SINCE_KEY); // you are here: nothing older counts
      await clearUnlockGuard();
      unlocked();
      return { status: 'ok', state: await panelState(state) };
    } catch (e) {
      if (!/incorrect pin/i.test(e.message || '')) return { status: 'error', error: e.message };
      const fails = guard.fails + 1;
      if (fails >= MAX_UNLOCK_FAILS) { await eraseEverything(); return { status: 'wiped' }; }
      await saveUnlockGuard({ fails, lastAt: Date.now() });
      return { status: 'bad', remaining: MAX_UNLOCK_FAILS - fails, nextWaitMs: unlockDelayMs(fails) };
    }
  },
  async COASTER_LOCK() { await lockKeystore(); return KS.getState(); },
  async COASTER_CHANGE_PIN({ oldPin, newPin }) {
    await guardPinAttempt(async () => {
      const wasLocked = KS.isLocked(); // it can lock while the form is open
      await KS.changePin(oldPin, newPin);
      if (!wasLocked) return;
      // changePin opens the keystore without loading the accounts, which would count as
      // unlocked and sign nothing. Unlock it properly.
      await KS.unlock(newPin);
      unlocked();
    });
    return true;
  },
  async COASTER_RESET_ALL() { await eraseEverything(); return true; },

  // ---- accounts ----
  // A name comes from the account's profile (kind 0) and from nowhere else. Without one the
  // account goes by a drink (names.js).
  async COASTER_ADD_ACCOUNT({ generate, secret, name }) {
    const made = await (generate ? KS.generateAccount() : KS.importSecret(secret, name));
    if (!name) await KS.renameAccount(made.pubkey, cocktailName(made.pubkey));
    else if (generate) await KS.renameAccount(made.pubkey, name);
    if (generate) await sset({ [UNSAVED_KEYS]: [...(await unsavedKeys()), made.pubkey] });
    return made;
  },
  COASTER_UNSAVED_KEYS: () => unsavedKeys(),
  COASTER_KEYS_SAVED: ({ pubkeys }) => keysSaved(pubkeys),
  COASTER_REORDER_ACCOUNTS: ({ pubkeys }) => KS.reorderAccounts(pubkeys),
  COASTER_SET_PROFILE: ({ pubkey, name, picture }) => KS.setProfile(pubkey, { name: name || cocktailName(pubkey), picture }),
  async COASTER_SET_ACTIVE({ pubkey }) {
    return panelState(await switchActive(pubkey));
  },
  async COASTER_REMOVE_ACCOUNT({ pubkey, pin }) {
    // This may be the only copy of the key, so it takes the PIN here, where no caller can skip it.
    await stepUpPin(pin);
    const state = await KS.removeAccount(pubkey);
    closeWalletClient(pubkey);
    await PERMS.clearAccount(pubkey);
    await BUDGETS.clearAccount(pubkey);
    await KINDS.clearAccount(pubkey);
    await RELAX.revokeAll();
    syncRelaxBadge();
    await forgetSecretReleases(null, pubkey);
    await clearSiteAccountsForPubkey(pubkey);
    await BASELINE.forget(pubkey);
    await keysSaved([pubkey]);
    const lists = { ...((await sget(NIP65_STORE))[NIP65_STORE] || {}) };
    delete lists[pubkey];
    await sset({ [NIP65_STORE]: lists });
    await changeActivity((all) => all.filter((e) => e.pubkey !== pubkey));
    return state;
  },
  async COASTER_REVEAL_KEY({ pubkey, pin }) {
    await stepUpPin(pin);
    return { nsec: self.NostrTools.nip19.nsecEncode(await KS.getPrivkey(pubkey)) };
  },
  // It can spend, so it is shown like a key: for the PIN, even while unlocked.
  async COASTER_REVEAL_WALLET({ pubkey, pin }) {
    await stepUpPin(pin);
    return { connection: await KS.getNwc(pubkey) };
  },
  // Every account's key and wallet connection, for the vault file the panel is about to encrypt.
  async COASTER_EXPORT_ALL({ pin }) {
    await stepUpPin(pin);
    const { accounts } = await KS.getState();
    return Promise.all(accounts.map(async (a) => ({
      pubkey: a.pubkey, npub: self.NostrTools.nip19.npubEncode(a.pubkey), name: a.name || '', picture: a.picture || '',
      nsec: self.NostrTools.nip19.nsecEncode(await KS.getPrivkey(a.pubkey)),
      // One wallet that cannot be read must not keep every key out of the backup. The panel says which.
      ...(await KS.getNwc(a.pubkey).then((nwc) => ({ nwc }), () => ({ nwc: '', walletLost: true }))),
    })));
  },
  async COASTER_RESTORE({ accounts }) {
    if (KS.isLocked()) throw new Error('Keystore is locked');
    const r = await self.AccountVault.restore((accounts || []).map((a) => (a && !a.name && a.pubkey ? { ...a, name: cocktailName(a.pubkey) } : a)), KS);
    await keysSaved([...r.added, ...r.present]); // the vault they came from is a copy
    return r;
  },

  // ---- what the panel read from relays ----
  // Relay lists and the lists a site might overwrite. The panel checked the signatures; the
  // author is checked again here, since these decide warnings.
  async COASTER_SEEN_EVENTS({ pubkey, events }) {
    if (!(await KS.hasAccount(pubkey))) return false;
    for (const ev of Array.isArray(events) ? events : []) {
      if (!ev || ev.pubkey !== pubkey || !self.NostrTools.verifyEvent(ev)) continue;
      if (ev.kind === 10002) await rememberSignedRelayList(ev);
      if (BASELINE.isTracked(ev.kind)) await BASELINE.recordIfNewer(pubkey, ev, ev.created_at || 0);
    }
    return true;
  },
  async COASTER_RELAYS_FOR({ pubkey }) { return relaysForAccount(pubkey); },
  COASTER_GET_RELAYS: () => getConfiguredRelays(),
  async COASTER_SET_RELAYS({ relays }) {
    const clean = {};
    for (const [url, f] of Object.entries(relays || {})) {
      // Typed by the person, so a relay on their own machine is fine. Lists read from a profile
      // are not given that (see profiles.js).
      if (!/^wss?:\/\/[^\s/]+/i.test(url)) throw new Error('Not a relay address');
      clean[url] = { read: !!f.read, write: !!f.write };
    }
    if (Object.keys(clean).length) await sset({ sidecar_relays: clean });
    else await new Promise((r) => chrome.storage.local.remove('sidecar_relays', r));
    return getConfiguredRelays();
  },

  // ---- settings ----
  async COASTER_GET_SETTINGS() { return panelSettings((await sget('sidecar_settings')).sidecar_settings); },
  async COASTER_SET_SETTINGS({ settings }) {
    const prev = (await sget('sidecar_settings')).sidecar_settings || {};
    const next = { ...prev, ...settings };
    await sset({ sidecar_settings: next });
    if (next.language !== prev.language) await self.SidecarI18n.reload();
    if ('autoLockMinutes' in settings) { await chrome.alarms.clear(AUTO_LOCK_ALARM); bumpAutoLock(); }
    if (next.weblnTakeover !== prev.weblnTakeover) tellTabs({ type: 'COASTER_EVENT', event: 'settings', weblnTakeover: next.weblnTakeover === true });
    return panelSettings(next);
  },

  // ---- sites ----
  // Everything the Sites tab draws, in one read, so a row can never mix two moments.
  async COASTER_GET_SITES() {
    const bindings = await getAllSiteAccounts();
    const authorized = await getAllAuthorized();
    const always = await getAllAlwaysActive();
    const noInvoices = await getAllInvoicesDisabled();
    const { accounts } = await KS.getState();
    const held = new Set(accounts.map((a) => a.pubkey));
    const levels = {};
    const grants = {};
    const budgets = {};
    for (const a of accounts) {
      levels[a.pubkey] = await PERMS.getAll(a.pubkey);
      grants[a.pubkey] = await KINDS.listFor(a.pubkey);
      budgets[a.pubkey] = await BUDGETS.getAll(a.pubkey);
    }
    const hosts = new Set([...Object.keys(bindings), ...Object.keys(authorized), ...Object.keys(noInvoices)]);
    for (const pk of held) {
      Object.keys(levels[pk]).forEach((h) => hosts.add(h));
      Object.keys(budgets[pk]).forEach((h) => hosts.add(h));
    }
    return [...hosts].sort().map((host) => {
      const pinned = held.has(bindings[host]) ? bindings[host] : null;
      const signedIn = (authorized[host] || []).filter((pk) => held.has(pk));
      const people = accounts.map((a) => a.pubkey).filter((pk) =>
        pk === pinned || signedIn.includes(pk) || levels[pk][host] || budgets[pk][host]);
      return {
        host, pinned, shared: signedIn.length >= 2, alwaysActive: always[host] === true, invoicesOff: noInvoices[host] === true,
        accounts: people.map((pk) => ({
          pubkey: pk, signedIn: signedIn.includes(pk),
          level: (levels[pk][host] && levels[pk][host].level) || 'ask',
          grants: (grants[pk] || []).filter((g) => g.host === host).map((g) => ({ kind: g.kind, d: g.d == null ? null : g.d })),
          budget: budgets[pk][host] || null,
        })),
      };
    });
  },
  async COASTER_SET_LEVEL({ pubkey, host, level }) {
    if (!(await KS.hasAccount(pubkey))) throw new Error('Unknown account');
    await PERMS.setLevel(pubkey, host, level);
    if (level === 'blocked') await forgetSecretReleases(host, pubkey);
    return true;
  },
  // Pin a site to another account, and make that account the active one: a site that signs in again
  // or reloads is given the active account, so pinning alone would bring the old one straight back.
  // The site still shows the old one until then, and the panel says so.
  async COASTER_MOVE_SITE({ host, pubkey }) {
    if (!(await KS.hasAccount(pubkey))) throw new Error('Unknown account');
    await setSiteAccount(host, pubkey);
    await RELAX.revokeForHost(host);
    await switchActive(pubkey);
    return true;
  },
  async COASTER_SET_ALWAYS_ACTIVE({ host, on }) { await setAlwaysActiveHost(host, on === true); return true; },
  async COASTER_SET_INVOICES_DISABLED({ host, disabled }) { await setInvoicesDisabled(host, disabled === true); return true; },
  async COASTER_REMOVE_SITE_ACCOUNT({ host, pubkey }) {
    // Everything it was allowed here goes with it, so signing in again starts from asking.
    await PERMS.removeHost(pubkey, host);
    await KINDS.revokeForHost(pubkey, host);
    await BUDGETS.revoke(pubkey, host);
    await RELAX.revoke(host, pubkey);
    syncRelaxBadge();
    await revokeWeblnRead(host, pubkey);
    await clearApproveCount(host, pubkey);
    await forgetSecretReleases(host, pubkey);
    forgetStandingApprovals(host);
    await removeAuthorizedAccount(host, pubkey);
    if ((await getSiteAccount(host)) === pubkey) await clearSiteAccount(host);
    return true;
  },
  async COASTER_REMOVE_KIND_GRANT({ host, pubkey, kind, d }) { await KINDS.revoke(host, pubkey, kind, d); return true; },
  async COASTER_SET_BUDGET({ host, pubkey, budgetSats }) {
    if (!(await KS.hasAccount(pubkey))) throw new Error('Unknown account');
    if (budgetSats > 0) await BUDGETS.setBudget(pubkey, host, { budgetSats, perPaymentSats: 0 });
    else await BUDGETS.revoke(pubkey, host);
    return true;
  },
  async COASTER_FORGET_SITE({ host }) {
    const { accounts } = await KS.getState();
    for (const { pubkey } of accounts) {
      await PERMS.removeHost(pubkey, host);
      await KINDS.revokeForHost(pubkey, host);
      await BUDGETS.revoke(pubkey, host);
    }
    await clearSiteAccount(host);
    await clearAuthorizedForHost(host);
    await clearAlwaysActiveHost(host);
    await clearInvoicesDisabled(host);
    forgetStandingApprovals(host);
    await revokeWeblnRead(host);
    await clearApproveCountsForHost(host);
    await forgetSecretReleases(host);
    await RELAX.revokeForHost(host);
    syncRelaxBadge();
    return true;
  },
  async COASTER_FORGET_ALL_SITES() {
    await BUDGETS.clearAll();
    await PERMS.clearAll();
    await KINDS.clearAll();
    await sset({ [SITE_ACCTS_KEY]: {}, [SITE_AUTHZ_KEY]: {}, [SITE_ALWAYS_ACTIVE_KEY]: {}, [SITE_INVOICES_DISABLED_KEY]: {}, [SECRET_RELEASE_KEY]: {} });
    await changeActivity(() => []);
    contentGrants.clear();
    decryptGrants.clear();
    pubkeyGrants.clear();
    await clearAllApproveCounts();
    await new Promise((r) => chrome.storage.session.remove(WEBLN_READ_GRANT_KEY, r));
    await RELAX.revokeAll();
    syncRelaxBadge();
    return true;
  },
  COASTER_GET_RELAX: () => RELAX.active(),
  // From the start again, for as long as it was first given.
  async COASTER_RESTART_RELAX({ host, pubkey }) {
    const g = (await RELAX.active()).find((x) => x.host === host && x.pubkey === pubkey);
    if (g) { await RELAX.grant(g.host, g.pubkey, g.duration); syncRelaxBadge(); }
    return !!g;
  },
  async COASTER_REVOKE_RELAX({ host, pubkey }) { await RELAX.revoke(host, pubkey); syncRelaxBadge(); return true; },

  // ---- activity ----
  async COASTER_GET_ACTIVITY({ pubkey }) { return (await allActivity()).filter((e) => !pubkey || e.pubkey === pubkey || !e.pubkey); },
  async COASTER_CLEAR_ACTIVITY({ pubkey }) {
    await changeActivity((all) => all.filter((e) => e.pubkey && e.pubkey !== pubkey));
    return true;
  },

  // ---- wallet ----
  COASTER_WALLET_META: ({ pubkey }) => walletMeta(pubkey),
  COASTER_WALLET_CONNECT: ({ pubkey, connection, force }) => connectWallet(pubkey, connection, force === true),
  COASTER_WALLET_RIZFUL: ({ pubkey, code }) => connectRizful(pubkey, code),
  async COASTER_WALLET_DISCONNECT({ pubkey }) { await KS.clearNwc(pubkey); closeWalletClient(pubkey); return true; },
  // The backup on relays: these write, open and compare it here, so the panel only carries it.
  COASTER_WALLET_BACKUP: ({ pubkey, after }) => walletBackupEvent(pubkey, after),
  COASTER_WALLET_BACKUP_DELETE: ({ pubkey, after }) => walletBackupDeletion(pubkey, after),
  COASTER_WALLET_BACKUP_MATCHES: ({ pubkey, event }) => walletBackupMatches(pubkey, event),
  COASTER_WALLET_RESTORE: ({ pubkey, events }) => restoreWallet(pubkey, events),
  COASTER_WALLET_BALANCE: ({ pubkey }) => walletBalance(pubkey),
  COASTER_WALLET_HISTORY: ({ pubkey }) => walletHistory(pubkey),
  COASTER_WALLET_RECEIVE: ({ pubkey, sats, memo }) => walletReceive(pubkey, sats, memo),
  COASTER_WALLET_PAID: ({ pubkey, invoice }) => walletInvoicePaid(pubkey, invoice),
  COASTER_WALLET_CAN_RECEIVE: ({ pubkey }) => walletCanReceive(pubkey),
  COASTER_WITHDRAW_READ: ({ link }) => withdrawRead(link),
  COASTER_WITHDRAW_CLAIM: (message) => withdrawClaim(message),
  COASTER_WALLET_REVIEW: (message) => reviewPayment(message),
  COASTER_WALLET_PAY: ({ pubkey, invoice }) => payFromPanel(pubkey, invoice),

  // ---- approvals ----
  COASTER_GET_PENDING: () => pendingView(),
  COASTER_GET_PROMPT_DATA({ id }) {
    const e = queue.find((x) => x.id === id);
    if (!e || !e.data || !callbacks.has(e.id)) throw new Error('Prompt expired');
    return e.data;
  },
  // The panel saying a card is on screen. Without it the queue would wait on a panel that
  // never drew one, and hold up everything behind it (PANEL_ACK_MS).
  COASTER_APPROVAL_SHOWN({ id }) {
    const e = queue.find((x) => x.id === id);
    if (e && e.state === 'showing' && e.display === 'panel') e.acked = true;
    return true;
  },
  // One card is one decision, however many requests it covers, so only the first of a batch
  // counts toward "you approve this a lot".
  COASTER_PROMPT_RESULT({ ids, action, extra }) {
    (ids || []).forEach((id, i) => settlePrompt(id, action, i ? { ...extra, uncounted: true } : extra));
    // Someone answered, so someone is here. Requests that need no answer do not count: a busy tab
    // would keep Coaster unlocked all night.
    bumpAutoLock();
    return true;
  },
  COASTER_REJECT_ALL_PENDING() {
    for (const e of [...queue]) if (callbacks.has(e.id)) settlePrompt(e.id, 'reject');
    return true;
  },
  COASTER_DISMISS_INTERRUPTED() {
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].state === 'interrupted') queue.splice(i, 1);
    qPersist();
    broadcastQueue();
    return true;
  },
  async COASTER_SHOW_TAB({ tabId }) {
    const tab = await chrome.tabs.update(tabId, { active: true });
    if (tab && tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true });
    return true;
  },
};

async function allActivity() { return (await sget(ACTIVITY_KEY))[ACTIVITY_KEY] || []; }

function announce(event, fields) {
  chrome.runtime.sendMessage({ type: 'COASTER_EVENT', event, ...fields }).catch(() => {});
}

function tellTabs(message) {
  chrome.tabs.query({}, (tabs) => {
    for (const t of tabs || []) if (t.id != null) chrome.tabs.sendMessage(t.id, message, () => void chrome.runtime.lastError);
  });
}

async function eraseEverything() {
  await lockKeystore();
  await new Promise((r) => chrome.storage.local.clear(r));
  await new Promise((r) => chrome.storage.session.clear(r));
}

async function handleControl(message, sendResponse) {
  try {
    if (!Object.prototype.hasOwnProperty.call(CONTROL, message.type)) throw new Error('Unknown control message: ' + message.type);
    await KS.ensureLoaded(); // an unlocked session survives the worker being stopped
    sendResponse({ ok: true, result: await CONTROL[message.type](message) });
  } catch (e) {
    sendResponse({ ok: false, error: e.message, errorKey: e.errorKey, errorParams: e.errorParams });
  }
}
