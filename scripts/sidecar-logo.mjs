// Sidecar's logo in two parts that lie on top of each other: the coupe in its own four tones,
// and the lettering, which pages paint in the color of their text (.sidecar-logo in style.css).
//   node scripts/sidecar-logo.mjs ../sidecar   writes icons/sidecar-coupe.svg and sidecar-letters.svg
// The shapes and the coupe's colors are the official ones, untouched.
import { readFileSync, writeFileSync } from 'node:fs';

const LETTERS = '#BDA1FF';
const source = readFileSync((process.argv[2] || '../sidecar') + '/icons/sidecar-logo.svg', 'utf8');
const paths = [...source.matchAll(/<path d="[^"]+" fill="([^"]+)"\/>/g)];
const coupe = paths.filter((m) => m[1] !== LETTERS).map((m) => m[0]);
const letters = paths.filter((m) => m[1] === LETTERS).map((m) => m[0].replace(` fill="${LETTERS}"`, ''));
if (coupe.length !== 4 || letters.length !== 7) throw new Error('the Sidecar logo has changed shape');

const write = (name, parts) => writeFileSync(new URL('../icons/' + name, import.meta.url),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 824 226">\n  ${parts.join('\n  ')}\n</svg>\n`);
write('sidecar-coupe.svg', coupe);
write('sidecar-letters.svg', letters);
