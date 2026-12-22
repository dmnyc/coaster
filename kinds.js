// What an event kind is called, and what to warn about before signing one.
// From Sidecar's prompt.js.
(function () {
  'use strict';
  const { tSec } = self.SidecarI18n;

  function kindLabels() {
    return {
      0: tSec('Profile metadata'), 1: tSec('Note'), 3: tSec('Follow list'), 4: tSec('Encrypted DM (legacy)'),
      5: tSec('Delete request'), 6: tSec('Repost'), 7: tSec('Reaction'), 8: tSec('Badge award'), 9: tSec('Chat message'),
      11: tSec('Thread'), 13: tSec('Seal'), 14: tSec('Direct message'), 15: tSec('File message'), 16: tSec('Generic repost'),
      17: tSec('Reaction (website)'), 20: tSec('Picture'), 21: tSec('Video'), 22: tSec('Short video'),
      62: tSec('Request to vanish'),
      1018: tSec('Poll response'), 1063: tSec('File metadata'), 1068: tSec('Poll'), 1111: tSec('Comment'),
      1222: tSec('Voice message'), 1244: tSec('Voice message reply'), 1311: tSec('Live chat message'),
      1337: tSec('Code snippet'), 1984: tSec('Report'), 1985: tSec('Label'),
      4454: tSec('DM device key'), 4455: tSec('DM key transfer'), 4550: tSec('Community post approval'),
      9041: tSec('Zap goal'), 9321: tSec('Nutzap'), 9734: tSec('Zap request'), 9735: tSec('Zap receipt'), 9802: tSec('Highlight'),
      10000: tSec('Mute list'), 10001: tSec('Pin list'), 10002: tSec('Relay list'), 10003: tSec('Bookmark list'),
      10004: tSec('Communities list'), 10005: tSec('Public chats list'), 10006: tSec('Blocked relays list'),
      10007: tSec('Search relays list'), 10008: tSec('Profile badges'), 10009: tSec('Groups list'),
      10012: tSec('Favorite relays list'), 10015: tSec('Interests list'), 10020: tSec('Media follows'),
      10030: tSec('Emoji list'), 10040: tSec('Trust provider list'), 10044: tSec('DM encryption key'), 10050: tSec('DM relay list'),
      10063: tSec('Blossom server list'),
      13194: tSec('Wallet info'), 22242: tSec('Relay auth'), 23194: tSec('Wallet request'), 23195: tSec('Wallet response'),
      24133: tSec('Remote signing handshake'), 24242: tSec('Blossom authorization'), 27235: tSec('HTTP auth'),
      30000: tSec('Follow set'), 30002: tSec('Relay set'), 30003: tSec('Bookmark set'), 30004: tSec('Curation set'),
      30005: tSec('Video set'), 30008: tSec('Badge set'), 30009: tSec('Badge definition'), 30015: tSec('Interest set'),
      30017: tSec('Marketplace stall'), 30018: tSec('Marketplace product'), 30023: tSec('Long-form article'),
      30024: tSec('Article draft'), 30030: tSec('Emoji set'), 30040: tSec('Publication index'),
      30041: tSec('Publication content'), 30078: tSec('App data'), 30311: tSec('Live event'),
      30312: tSec('Interactive room'), 30313: tSec('Conference event'), 30315: tSec('User status'),
      30402: tSec('Classified listing'), 30403: tSec('Classified listing draft'), 30818: tSec('Wiki article'),
      31234: tSec('Draft event'), 31922: tSec('Calendar event (date)'), 31923: tSec('Calendar event (time)'),
      31924: tSec('Calendar'), 31925: tSec('Calendar RSVP'), 31989: tSec('Handler recommendation'),
      31990: tSec('Handler info'), 34235: tSec('Video (addressable)'), 34236: tSec('Short video (addressable)'),
      34550: tSec('Community definition'), 39089: tSec('Starter pack'), 39092: tSec('Media starter pack'),
      39701: tSec('Web bookmark'),
    };
  }

  // Kinds that delete events, or normally belong to a wallet's own key rather than a site.
  function kindWarnings() {
    return {
      5: tSec('Deletes other events. Make sure you intended this.'),
      62: tSec('Asks relays to delete all of your events. Make sure you intended this.'),
      23194: tSec("Wallet requests are normally signed by the wallet app's own key, not your identity key. Unusual for a site to ask for this."),
      23195: tSec("Wallet responses are normally signed by the wallet app's own key, not your identity key. Unusual for a site to ask for this."),
      24133: tSec('This is a remote-signing handshake. Approving it could hand control of your account to another app or device.'),
    };
  }
  // The number beside the name, always: a translated name alone could be wrong, and the
  // number is what the event actually is (docs/i18n-design.md §3.7).
  function label(kind) {
    if (kind == null) return '—';
    const label = kindLabels()[kind];
    if (label) return kind + ' · ' + label;
    // Not in the table, but the range still says something: ephemeral, replaceable or
    // addressable (event-summary.js). The number stays, as it does for every kind.
    const range = self.SidecarEventSummary.kindRange(kind);
    if (range === 'ephemeral') return tSec('{{kind}} (ephemeral event)', { kind });
    if (range === 'replaceable') return tSec('{{kind}} (replaceable event)', { kind });
    if (range === 'addressable') return tSec('{{kind}} (addressable event)', { kind });
    return tSec('{{kind}} (unrecognized kind)', { kind });
  }
  // An ephemeral event is not a caution: it is only passed on, and nothing of the
  // account's is replaced. The card says so in a calm note, not the amber box that
  // means "review before approving" (kind-warn without kind-note).
  function isNote(kind) {
    return kind != null && !kindWarnings()[kind] && !kindLabels()[kind]
      && self.SidecarEventSummary.kindRange(kind) === 'ephemeral';
  }
  function warning(kind) {
    if (kind == null) return null;
    if (kindWarnings()[kind]) return kindWarnings()[kind];
    if (kindLabels()[kind]) return null;
    // Said by what the range does to the account's events, not as a bare "unrecognized".
    // An ephemeral event is passed on and not kept; the other two replace an earlier one.
    const range = self.SidecarEventSummary.kindRange(kind);
    if (range === 'ephemeral') return tSec('Ephemeral: relays pass it on without keeping it. It’s still signed by your key.');
    if (range === 'replaceable') return tSec('Replaces your last event of this kind. Review carefully before approving.');
    if (range === 'addressable') return tSec('Replaces your earlier event with the same identifier. Review carefully before approving.');
    return tSec('Unrecognized event kind. Review carefully before approving.');
  }

  // Just the name, for a sentence: "Note", or "kind 12345" for one with no name.
  function name(kind) {
    return kindLabels()[kind] || tSec('kind {{kind}}', { kind });
  }

  // The icon beside a signed kind in Activity: Sidecar's choices, and the same idea for kinds it
  // leaves to the feather. The feather means "you wrote this", and is what a new kind gets.
  const ICONS = {
    userCheck: [0, 30315], accounts: [3, 4550, 10004, 10009, 10020, 30000, 34550, 39089, 39092], mail: [4, 14, 15, 1222, 1244],
    trash: [5, 62], repeat: [6, 16], heart: [7, 17, 10030, 30030], award: [8, 10008, 30008, 30009], barChart: [1018, 1068],
    lock: [13, 1059], messageCircle: [9, 11, 1111, 1311], fileText: [1337, 30023, 30024, 30818], pin: [1985, 10001, 10015, 30015],
    key: [4454, 4455, 10044], zap: [9041, 9321, 9734, 9735, 13194, 23194, 23195], highlighter: [9802], userX: [10000],
    wifi: [10002, 10006, 10007, 10012, 10050, 30002], flower: [10063, 24242], tower: [22242], share: [24133], globe: [27235],
    copy: [30078], bookmark: [10003, 30003, 39701], warn: [1984],
  };
  const iconOf = new Map(Object.entries(ICONS).flatMap(([name, kinds]) => kinds.map((kind) => [kind, name])));
  const icon = (kind) => iconOf.get(kind) || 'feather';

  self.CoasterKinds = { label, name, warning, isNote, icon };
})();
