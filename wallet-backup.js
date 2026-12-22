// A wallet connection saved on the account's own relays (NIP-78), encrypted to its own key.
// The record is Sidecar's, tag for tag, so either extension restores what the other saved.
//
// This is the only thing Coaster publishes. The worker writes, signs and opens the record, so
// the connection string never comes here; this file finds relays, reads and sends.
(function () {
  'use strict';
  const NT = self.NostrTools;
  const P = self.SidecarRelayPolicy;
  const { t } = self.SidecarI18n;
  const { send } = self.CoasterUI;
  const DTAG = 'sidecar:nwc-backup';
  // Apps that save the same thing under a name of their own. Restored from, never written to.
  const OTHERS = ['nwc-wallet-backup', 'zapcooking-nwc-backup']; // Wisp, zap.cooking
  const WAIT_MS = 7000;
  const PUBLISH_MS = 12000;
  const EOSE = 'closed automatically on eose'; // what nostr-tools gives as the reason

  const dOf = (e) => (e.tags.find((x) => x[0] === 'd') || [])[1];
  const RETRY_MS = 2000;
  // Several relays failing together is this browser or the network, not all of them being down.
  const unreachable = (none) => new Error(none ? t('None of your relays would open. Try again in a minute, or restart the browser.') : t('Could not reach your relays to check for a backup.'));

  // Where the account writes, and Settings' relays with them. Read from the same places, so a
  // backup is looked for where it was put. An account's list may name an address on some
  // private network; only one typed in Settings is contacted there.
  async function relays(pubkey) {
    const { sidecar_nip65: lists } = await chrome.storage.local.get('sidecar_nip65');
    if (!lists || !lists[pubkey]) await self.CoasterProfiles.relayList(pubkey);
    const [map, typed] = await Promise.all([send('COASTER_RELAYS_FOR', { pubkey }), send('COASTER_GET_RELAYS')]);
    const urls = P.writeRelays(map).concat(P.readRelays(typed)).filter((u) => typed[u] || !P.isPrivateAddress(u));
    return [...new Set(urls.map((u) => { try { return NT.utils.normalizeURL(u); } catch (_) { return null; } }).filter(Boolean))];
  }

  // Every relay's copies, and whether all of them really answered. A relay that connects and says
  // nothing ends the same way as one that has nothing, only later: the clock tells them apart.
  // `none`: two or more, and not one could be connected to, even on a second try.
  async function ask(urls, pubkey, tags) {
    const first = await askOnce(urls, pubkey, tags);
    if (!first.none) return first;
    await new Promise((r) => setTimeout(r, RETRY_MS));
    return askOnce(urls, pubkey, tags);
  }
  function askOnce(urls, pubkey, tags) {
    const events = [];
    let failed = 0;
    return Promise.all(urls.map((url) => new Promise((resolve) => {
      const start = Date.now();
      self.CoasterProfiles.pool().subscribeEose([url], { kinds: [30078], authors: [pubkey], '#d': tags }, {
        maxWait: WAIT_MS,
        onevent: (e) => { if (e.kind === 30078 && e.pubkey === pubkey && tags.includes(dOf(e)) && NT.verifyEvent(e)) events.push(e); },
        onclose: (why) => { if (/^(connection|relay connection) (failed|timed out)/.test(String((why || [])[0]))) failed++; resolve((why || [])[0] === EOSE && Date.now() - start < WAIT_MS); },
      });
    }))).then((ok) => ({ events, sure: ok.length > 0 && ok.every(Boolean), none: urls.length > 1 && failed === urls.length }));
  }
  // An empty record, or one marked deleted, is a deleted backup, and outranks older copies.
  const newest = (events, tag) => events.filter((e) => dOf(e) === tag).sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1))[0] || null;
  const live = (e) => (e && e.content && !e.tags.some((x) => x[0] === 'deleted') ? e : null);

  // { state, at }. `at` is the newest record's time, which a replacement has to come after.
  //   none | current | stale (another wallet) | unknown (could not tell, never shown as "none")
  async function check(pubkey) {
    try {
      const { events, sure } = await ask(await relays(pubkey), pubkey, [DTAG]);
      const last = newest(events, DTAG);
      const at = last ? last.created_at : 0;
      if (!live(last)) return { state: last || sure ? 'none' : 'unknown', at };
      return { state: await send('COASTER_WALLET_BACKUP_MATCHES', { pubkey, event: last }), at };
    } catch (_) { return { state: 'unknown', at: 0 }; }
  }

  // Sent to every relay; one that keeps it is enough. A relay that could not be reached
  // resolves with words rather than failing, so those are read too.
  async function publish(urls, event) {
    const attempt = async () => {
      const cap = () => new Promise((r) => setTimeout(() => r('connection failure: no answer'), PUBLISH_MS));
      const all = await Promise.allSettled(self.CoasterProfiles.pool().publish(urls, event).map((p) => Promise.race([p, cap()])));
      return all.filter((r) => r.status === 'fulfilled' && !/^connection failure:/.test(String(r.value))).length;
    };
    let kept = urls.length ? await attempt() : 0;
    // None at all is more often a dead connection than every relay being down: once more, afresh.
    if (!kept && urls.length) { self.CoasterProfiles.pool().close(urls); kept = await attempt(); }
    if (!kept) throw new Error(t('None of your relays accepted it. Try again later.'));
  }

  async function save(pubkey) {
    const urls = await relays(pubkey);
    const { events } = await ask(urls, pubkey, [DTAG]);
    const last = newest(events, DTAG);
    await publish(urls, await send('COASTER_WALLET_BACKUP', { pubkey, after: last ? last.created_at : 0 }));
  }

  async function restore(pubkey) {
    const { events, sure, none } = await ask(await relays(pubkey), pubkey, [DTAG, ...OTHERS]);
    const own = live(newest(events, DTAG));
    const found = own ? [own] : OTHERS.map((d) => live(newest(events, d))).filter(Boolean).sort((a, b) => b.created_at - a.created_at);
    if (!found.length) throw sure ? new Error(t('No wallet backup found on your relays.')) : unreachable(none);
    return send('COASTER_WALLET_RESTORE', { pubkey, events: found });
  }

  // A relay may ignore a request to delete, so the record is first replaced by an empty one.
  // Then they are asked again: the answer is how many still hold a copy, not what was sent.
  async function remove(pubkey) {
    const urls = await relays(pubkey);
    const last = newest((await ask(urls, pubkey, [DTAG])).events, DTAG);
    const { empty, request } = await send('COASTER_WALLET_BACKUP_DELETE', { pubkey, after: last ? last.created_at : 0 });
    await publish(urls, empty);
    await publish(urls, request).catch(() => {});
    const counts = await Promise.all(urls.map((u) => ask([u], pubkey, [DTAG]).then((r) => (r.events.some(live) ? 1 : 0))));
    return counts.reduce((a, b) => a + b, 0);
  }

  self.WalletBackup = { check, save, restore, remove };
})();
