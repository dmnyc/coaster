// Reading an account's own profile, relay list and follow list from relays, so accounts have
// names and pictures and the overwrite warnings have something to compare against.
//
// Nothing here publishes; the one thing Coaster does is in wallet-backup.js. An account's own write relays are the authority; the
// indexers are where to learn which relays those are.
(function () {
  'use strict';
  const P = self.SidecarRelayPolicy;
  const NT = self.NostrTools;
  const { send } = self.CoasterUI;
  const MAX_RELAYS = 8;
  const WAIT_MS = 5000;
  let shared = null;
  const pool = () => shared || (shared = self.SidecarWsGuard.tend(new NT.SimplePool({ websocketImplementation: self.SidecarWsGuard.impl() })));

  const newest = (events, kind) => events.filter((e) => e.kind === kind).sort((a, b) => b.created_at - a.created_at)[0] || null;

  // One filter per call: this build of nostr-tools takes a filter, not a list of them.
  // `onevent` hears each good event as it arrives; the answer itself waits for every relay.
  async function read(relays, filter, onevent) {
    if (!relays.length) return [];
    try {
      const events = [];
      await new Promise((resolve) => pool().subscribeEose(relays, filter, {
        maxWait: WAIT_MS,
        onevent(e) {
          if (!filter.authors.includes(e.pubkey) || !filter.kinds.includes(e.kind) || !NT.verifyEvent(e)) return;
          events.push(e);
          if (onevent) onevent(e);
        },
        onclose: resolve,
      }));
      return events;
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

  // One slow relay holds up each round of this for seconds, so `onProfile` is given the first
  // profile any relay has, and again whenever a newer one turns up.
  async function lookUp(pubkey, onProfile) {
    let shown = null;
    const early = (e) => {
      if (e.kind !== 0 || (shown && shown.created_at >= e.created_at)) return;
      const p = profileOf(e);
      if (!p) return;
      shown = e;
      onProfile(p);
    };
    const configured = Object.entries(await send('COASTER_GET_RELAYS')).filter(([, f]) => f.read !== false).map(([u]) => u);
    const indexers = P.NIP65_INDEXER_RELAYS;
    if (onProfile) read([...new Set([...configured, ...P.INDEXER_RELAYS])], { kinds: [0], authors: [pubkey] }, early);
    const lists = await read([...new Set([...indexers, ...configured])], { kinds: [10002], authors: [pubkey] });
    const list = newest(lists, 10002);
    const own = ((list && P.listFromTags(list.tags)) || { write: [] }).write.filter((u) => !P.isPrivateAddress(u));
    const relays = [...new Set([...own.slice(0, MAX_RELAYS), ...configured, ...P.INDEXER_RELAYS])];
    const events = await read(relays, { kinds: [0, 3, 10000], authors: [pubkey] }, onProfile && early);
    const profile = newest(shown ? [...events, shown] : events, 0);
    return { events: [list, profile, newest(events, 3), newest(events, 10000)].filter(Boolean), profile: profile && profileOf(profile) };
  }

  // Names and pictures of people met in passing, such as whoever sent a zap: all in one question, kept
  // only while the panel is open. `onName` is called as each is found.
  const met = new Map(); // pubkey -> { name, picture, at }, or null once asked for
  const nameFor = (pubkey) => (met.get(pubkey) || {}).name || '';
  const pictureFor = (pubkey) => (met.get(pubkey) || {}).picture || '';
  async function names(pubkeys, onName) {
    const ask = [...new Set(pubkeys)].filter((pk) => !met.has(pk));
    if (!ask.length) return;
    for (const pk of ask) met.set(pk, null);
    const configured = Object.entries(await send('COASTER_GET_RELAYS')).filter(([, f]) => f.read !== false).map(([u]) => u);
    await read([...new Set([...configured, ...P.INDEXER_RELAYS])], { kinds: [0], authors: ask }, (e) => {
      const p = profileOf(e);
      if (!p || (met.get(e.pubkey) || { at: 0 }).at >= e.created_at) return;
      // A stranger's profile must not have this browser ask something on the home network.
      met.set(e.pubkey, { name: p.name, picture: P.isPrivateAddress(p.picture.replace(/^https:/i, 'wss:')) ? '' : p.picture, at: e.created_at });
      onName(e.pubkey);
    });
  }

  // Only the relay list, for something about to be written that cannot wait for the rest.
  async function relayList(pubkey) {
    const configured = Object.keys(await send('COASTER_GET_RELAYS'));
    const list = newest(await read([...new Set([...P.NIP65_INDEXER_RELAYS, ...configured])], { kinds: [10002], authors: [pubkey] }), 10002);
    if (list) await send('COASTER_SEEN_EVENTS', { pubkey, events: [list] });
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

  self.CoasterProfiles = { lookUp, names, nameFor, pictureFor, refresh, relayList, pool };
})();
