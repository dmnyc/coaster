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
})(typeof self !== 'undefined' ? self : globalThis);
