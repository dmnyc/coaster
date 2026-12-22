// The floor behind the interface: penny tile, small round tiles as in an old bar.
//   node scripts/tile.mjs   writes textures/penny-tile.svg
//
// Circles packed as tightly as circles pack, so a row is √3/2 of a tile's spacing above the next.
// The repeat is 19 by 33, whole pixels so no seam shows, and within 0.3% of the true 19 x √3.
// It is gray and lit from the lower right, where the candle stands: style.css adds the light.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const W = 19, H = 33, R = 8.25; // R leaves 2.5 of grout between tiles
const at = [[0, 0], [W, 0], [0, H], [W, H], [W / 2, H / 2]];
export const TILE = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <linearGradient id="lit" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#303030"/><stop offset="1" stop-color="#4c4c4c"/></linearGradient>
  <path fill="#1c1c1c" d="M0 0H${W}V${H}H0Z"/>
  <g fill="url(#lit)">${at.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${R}"/>`).join('')}</g>
</svg>
`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = new URL('../textures/', import.meta.url);
  mkdirSync(dir, { recursive: true });
  writeFileSync(new URL('penny-tile.svg', dir), TILE);
}
