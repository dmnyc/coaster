// The Coaster logo: the mark with its name.  node scripts/logo.mjs   writes brand/.
//
// The name is Outfit Medium (Google Fonts, SIL Open Font License 1.1), kerned, spaced and
// converted to outlines, so no font ships with it. Its sizes come from the mark, which is
// 480 across with a ring 20 wide:
//
//   letter height        120   a quarter of the mark
//   added letter space    40   twice the ring
//   gap beside the mark  120   the letter height
//   stacked              the same word scaled to exactly the width of the mark,
//                        80 below it, the radius of the troughs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COLOR, path } from './icon.mjs';

export const MARK = 480, CAP = 120, GAP = 120, DROP = 80;
export const WIDTH = 990.17; // of the word at that height, edge to edge
const LETTERS = {
  C: 'M60.51 121.71Q47.49 121.71 36.43 117Q25.37 112.29 17.14 103.8Q8.91 95.31 4.46 84.09Q0 72.86 0 60Q0 47.14 4.46 35.91Q8.91 24.69 17.14 16.29Q25.37 7.89 36.43 3.09Q47.49 -1.71 60.51 -1.71Q75.09 -1.71 85.71 3.09Q96.34 7.89 104.57 16.11L91.2 29.49Q85.89 23.66 78.26 20.4Q70.63 17.14 60.51 17.14Q51.6 17.14 44.23 20.23Q36.86 23.31 31.46 29.06Q26.06 34.8 23.14 42.69Q20.23 50.57 20.23 60Q20.23 69.43 23.14 77.31Q26.06 85.2 31.46 90.94Q36.86 96.69 44.23 99.77Q51.6 102.86 60.51 102.86Q71.49 102.86 79.11 99.51Q86.74 96.17 92.06 90.34L105.43 103.71Q97.2 112.11 86.06 116.91Q74.91 121.71 60.51 121.71Z',
  O: 'M213.49 121.71Q200.63 121.71 189.49 116.91Q178.34 112.11 169.94 103.63Q161.54 95.14 156.83 83.91Q152.11 72.69 152.11 59.83Q152.11 46.97 156.83 35.83Q161.54 24.69 169.86 16.2Q178.17 7.71 189.23 3Q200.29 -1.71 213.14 -1.71Q226 -1.71 237.06 3Q248.11 7.71 256.51 16.2Q264.91 24.69 269.63 35.91Q274.34 47.14 274.34 60Q274.34 72.86 269.63 84.09Q264.91 95.31 256.6 103.71Q248.29 112.11 237.23 116.91Q226.17 121.71 213.49 121.71ZM213.14 102.86Q225.31 102.86 234.49 97.37Q243.66 91.89 248.89 82.2Q254.11 72.51 254.11 59.83Q254.11 50.4 251.11 42.6Q248.11 34.8 242.63 29.06Q237.14 23.31 229.69 20.23Q222.23 17.14 213.14 17.14Q201.14 17.14 191.97 22.54Q182.8 27.94 177.57 37.54Q172.34 47.14 172.34 59.83Q172.34 69.26 175.34 77.23Q178.34 85.2 183.74 90.86Q189.14 96.51 196.69 99.69Q204.23 102.86 213.14 102.86Z',
  A: 'M316.91 120 366.29 0H380L429.03 120H407.77L369.37 22.8H376.57L337.83 120ZM341.26 96.86V79.71H404.86V96.86Z',
  S: 'M515.49 121.71Q501.26 121.71 491.31 116.57Q481.37 111.43 473.49 101.49L486.86 88.11Q491.83 95.31 498.69 99.34Q505.54 103.37 516.17 103.37Q526.11 103.37 532.03 99.26Q537.94 95.14 537.94 87.94Q537.94 81.94 534.86 78.17Q531.77 74.4 526.71 71.91Q521.66 69.43 515.57 67.46Q509.49 65.49 503.4 63Q497.31 60.51 492.26 56.74Q487.2 52.97 484.11 46.97Q481.03 40.97 481.03 31.71Q481.03 21.09 486.26 13.63Q491.49 6.17 500.4 2.23Q509.31 -1.71 520.29 -1.71Q532.11 -1.71 541.46 2.91Q550.8 7.54 556.63 14.74L543.26 28.11Q538.11 22.29 532.54 19.46Q526.97 16.63 519.77 16.63Q510.86 16.63 505.8 20.23Q500.74 23.83 500.74 30.34Q500.74 35.83 503.83 39.17Q506.91 42.51 511.97 44.83Q517.03 47.14 523.11 49.2Q529.2 51.26 535.29 53.83Q541.37 56.4 546.43 60.43Q551.49 64.46 554.57 70.8Q557.66 77.14 557.66 86.74Q557.66 102.86 546.26 112.29Q534.86 121.71 515.49 121.71Z',
  T: 'M642.4 120V3.43H662.11V120ZM603.31 18V0H701.2V18Z',
  E: 'M758.34 120V0H778.06V120ZM771.89 120V102H839.09V120ZM771.89 67.37V50.06H833.26V67.37ZM771.89 18V0H838.23V18Z',
  R: 'M913.03 69.09V52.8H943.37Q952.46 52.8 957.51 48.09Q962.57 43.37 962.57 34.97Q962.57 27.43 957.6 22.29Q952.63 17.14 943.54 17.14H913.03V0H944.4Q955.71 0 964.29 4.54Q972.86 9.09 977.57 16.89Q982.29 24.69 982.29 34.63Q982.29 45.09 977.57 52.8Q972.86 60.51 964.29 64.8Q955.71 69.09 944.4 69.09ZM899.49 120V0H919.2V120ZM965.31 120 923.31 67.89 941.66 61.2 990.17 120Z',
};
const word = Object.values(LETTERS).join('');
const n = (v) => String(+v.toFixed(3));

function svg(w, h, place, ink) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(w)} ${n(h)}" role="img" aria-label="Coaster">\n` +
    `  <path fill="${COLOR}" fill-rule="evenodd" d="${path()}"/>\n` +
    `  <path fill="${ink}" transform="${place}" d="${word}"/>\n</svg>\n`;
}
const OVERSHOOT = 2; // C, O and S dip just below the baseline; leave them room
const SCALE = MARK / WIDTH;
export const horizontal = (ink) => svg(MARK + GAP + WIDTH, MARK, `translate(${MARK + GAP} ${(MARK - CAP) / 2})`, ink);
export const stacked = (ink) => svg(MARK, MARK + DROP + (CAP + OVERSHOOT) * SCALE, `translate(0 ${MARK + DROP}) scale(${+SCALE.toFixed(6)})`, ink);

const DARK = '#18181B', LIGHT = '#FFFFFF';
export const FILES = {
  'logo-horizontal.svg': horizontal(DARK),
  'logo-horizontal-on-dark.svg': horizontal(LIGHT),
  'logo-stacked.svg': stacked(DARK),
  'logo-stacked-on-dark.svg': stacked(LIGHT),
  // The name by itself, for the lock screen, which gives it the color of its text.
  '../icons/name.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -2 ${WIDTH} ${CAP + 4}" role="img" aria-label="Coaster">\n  <path d="${word}"/>\n</svg>\n`,
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'brand');
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(FILES)) writeFileSync(join(dir, name), text);
}
