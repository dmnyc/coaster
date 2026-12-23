// The Coaster mark, built from circles.  node scripts/icon.mjs   writes the five SVGs.
//
// Upright, origin at the center, y down, outer radius 240:
//
//   outer edge    radius 240             center (0, 0)
//   inner edge    radius 220             center (0, 0)          the ring is 240/12 wide
//   troughs       radius  80             center (±60√5, 40)     80 = 240/3
//   crest         radius 125             center (0, 195)
//
// Every join is a true tangent, because the centers are exactly the right distance apart:
//
//   trough inside inner edge   (60√5)² + 40²          = 19600 = 140² = (220 - 80)²
//   trough beside crest        (60√5)² + (195 - 40)²  = 42025 = 205² = (125 + 80)²
//
// The 16px version moves the whole inner outline in by 30. The centers stay where they
// are and both sums above still hold: 190 - 50 = 140, and 155 + 50 = 205.
//
// The finished mark is turned 45° so the drink pools at the lower right.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const OUTER = 240;
export const COLOR = '#EA772F';
export const EGGSHELL = '#F0EAD6';
export const INK = '#18181B';
export const TROUGH = { x: 60 * Math.sqrt(5), y: 40 };
export const CREST = { x: 0, y: 195 };

export function geometry(inset = 0) {
  const inner = 220 - inset, trough = 80 - inset, crest = 125 + inset;
  // Where two tangent circles touch, on the line through their centers.
  const rim = { x: TROUGH.x * inner / (inner - trough), y: TROUGH.y * inner / (inner - trough) };
  const k = crest / (crest + trough);
  const join = { x: TROUGH.x * k, y: CREST.y + (TROUGH.y - CREST.y) * k };
  return { inner, trough, crest, rim, join };
}

export function path(inset = 0) {
  const g = geometry(inset);
  const n = (v) => String(+v.toFixed(3));
  const at = (x, y) => { // turn 45° counterclockwise, then move into a 480 box
    const c = Math.SQRT1_2;
    return n(OUTER + (x + y) * c) + ' ' + n(OUTER + (y - x) * c);
  };
  const arc = (r, large, sweep, x, y) => `A${r} ${r} 0 ${large} ${sweep} ${at(x, y)}`;
  return `M0 ${OUTER}a${OUTER} ${OUTER} 0 1 0 480 0a${OUTER} ${OUTER} 0 1 0 -480 0Z` +
    'M' + at(-g.rim.x, g.rim.y) +
    arc(g.inner, 1, 1, g.rim.x, g.rim.y) +
    arc(g.trough, 0, 1, g.join.x, g.join.y) +
    arc(g.crest, 0, 0, -g.join.x, g.join.y) +
    arc(g.trough, 0, 1, -g.rim.x, g.rim.y) + 'Z';
}

// Filled, for the browser's own icons: a toolbar can be any color, and a hollow ring lets it
// through. The disc ends under the middle of the ring's thinnest part, so no fill shows outside.
export function svg(inset = 0, filled = false) {
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 480" role="img" aria-label="Coaster">\n' +
    (filled ? `  <circle cx="${OUTER}" cy="${OUTER}" r="230" fill="${INK}"/>\n` : '') +
    `  <path fill="${COLOR}" fill-rule="evenodd" d="${path(inset)}"/>\n</svg>\n`;
}

export const FILES = {
  'icons/icon.svg': svg(0),
  'icons/icon-small.svg': svg(30),
  'icons/person.svg': svg(0).replace(' role="img" aria-label="Coaster"', '').replace(COLOR, EGGSHELL), // an account without a picture
  'brand/icon-filled.svg': svg(0, true), // icon32, icon48 and icon128.png
  'brand/icon-filled-small.svg': svg(30, true), // icon16.png
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..');
  for (const [name, text] of Object.entries(FILES)) writeFileSync(join(dir, name), text);
}
