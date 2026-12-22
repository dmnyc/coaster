// Reading an account's own profile, relay list and follow list from relays, so accounts have
// names and pictures and the overwrite warnings have something to compare against.
//
// Read only: Coaster never publishes. An account's own write relays are the authority; the
// indexers are where to learn which relays those are.
(function () {
  'use strict';
  const P = self.SidecarRelayPolicy;
  const NT = self.NostrTools;
  const { send } = self.CoasterUI;
  const MAX_RELAYS = 8;
  const WAIT_MS = 5000;
  let pool = null;

  const newest = (events, kind) => events.filter((e) => e.kind === kind).sort((a, b) => b.created_at - a.created_at)[0] || null;

  // One filter per call: this build of nostr-tools takes a filter, not a list of them.
  async function read(relays, filter) {
    if (!relays.length) return [];
    if (!pool) pool = new NT.SimplePool({ websocketImplementation: self.SidecarWsGuard.impl() });
    try {
      const events = await pool.querySync(relays, filter, { maxWait: WAIT_MS });
      return events.filter((e) => filter.authors.includes(e.pubkey) && filter.kinds.includes(e.kind) && NT.verifyEvent(e));
    } catch (_) { return []; }
  }

  // Only a profile that says something: { name, picture }, both plain text.
  function profileOf(ev) {
    let p = null;
    try { p = JSON.parse(ev.content); } catch (_) {}
    if (!p || typeof p !== 'object') return null;
    const text = (v) => (typeof v === 'string' ? v.trim() : '');
    return { name: (text(p.display_name) || text(p.name)).slice(0, 60), picture: /^https:\/\//i.test(text(p.picture)) ? text(p.picture).slice(0, 2000) : '' };
  }

  async function lookUp(pubkey) {
    const configured = Object.entries(await send('COASTER_GET_RELAYS')).filter(([, f]) => f.read !== false).map(([u]) => u);
    const indexers = P.NIP65_INDEXER_RELAYS;
    const lists = await read([...new Set([...indexers, ...configured])], { kinds: [10002], authors: [pubkey] });
    const list = newest(lists, 10002);
    const own = ((list && P.listFromTags(list.tags)) || { write: [] }).write.filter((u) => !P.isPrivateAddress(u));
    const relays = [...new Set([...own.slice(0, MAX_RELAYS), ...configured, ...P.INDEXER_RELAYS])];
    const events = await read(relays, { kinds: [0, 3, 10000], authors: [pubkey] });
    const profile = newest(events, 0);
    return { events: [list, profile, newest(events, 3), newest(events, 10000)].filter(Boolean), profile: profile && profileOf(profile) };
  }

  // Look an account up and hand what was found to the worker. True when its name or picture
  // may have changed.
  async function refresh(pubkey) {
    const { events, profile } = await lookUp(pubkey);
    if (events.length) await send('COASTER_SEEN_EVENTS', { pubkey, events });
    if (!profile) return false;
    await send('COASTER_SET_PROFILE', { pubkey, name: profile.name, picture: profile.picture });
    return true;
  }

  self.CoasterProfiles = { lookUp, refresh };
})();
