// The names of things: accounts without one, and sites.
//
// The name an account goes by until its profile gives it one: a drink, the same every time for
// the same key. From Sidecar's stream-core.js, so a person without a name has one name in both.
(function (root) {
  'use strict';
  const COCKTAILS = ['Negroni', 'Martini', 'Manhattan', 'Boulevardier', 'Sidecar', 'Daiquiri',
    'Margarita', 'Sazerac', 'Aviation', 'Gimlet', 'Cosmopolitan', 'Vesper', 'Bellini', 'Mojito',
    'Paloma', 'Spritz', 'Mule', 'Sour', 'Highball', 'Collins', 'Julep', 'Cobbler', 'Americano',
    'Bramble', 'Gibson', 'Stinger', 'Hurricane', 'Gascogne', 'Martinez', 'Bijou'];
  const ADJECTIVES = ['Velvet', 'Smoky', 'Golden', 'Midnight', 'Gilded', 'Bitter', 'Spiced',
    'Twilight', 'Crimson', 'Amber', 'Dry', 'Vintage', 'Frosted', 'Burnt', 'Silken', 'Oaked',
    'Sparkling', 'Top-Shelf', 'Neat', 'Mahogany', 'Botanical', 'Barrel-Aged', 'Hush', 'Last-Call'];
  root.cocktailName = (pubkey) => {
    let hash = 2166136261;
    for (const char of String(pubkey || '')) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
    return ADJECTIVES[hash % ADJECTIVES.length] + ' ' + COCKTAILS[Math.floor(hash / ADJECTIVES.length) % COCKTAILS.length];
  };

  // The name a site's permissions are kept under: its host, or '' for anything that is not a web
  // page. Plain http is a site of its own, as anyone on the network can speak for it. A page on
  // this computer is the exception: nothing travels.
  root.siteKey = (address) => {
    let u;
    try { u = new URL(address); } catch (_) { return ''; }
    if (u.protocol === 'https:') return u.host;
    if (u.protocol !== 'http:') return '';
    return /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$/.test(u.hostname) ? u.host : 'http://' + u.host;
  };
})(typeof self !== 'undefined' ? self : globalThis);
