// Builds dist/coaster-<version>.zip from the files the extension uses, and refuses one that has
// grown past the limit: being small is the point of it.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TARGET = 1.2e6;
const LIMIT = 1.5e6;
const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);

const files = [
  'manifest.json',
  ...readdirSync('.').filter((f) => /\.(js|html|css)$/.test(f)),
  ...readdirSync('icons').map((f) => 'icons/' + f),
  ...readdirSync('fonts').map((f) => 'fonts/' + f),
  ...readdirSync('textures').map((f) => 'textures/' + f),
  ...readdirSync('locales').map((f) => 'locales/' + f),
  ...readdirSync('_locales').map((l) => `_locales/${l}/messages.json`),
].filter((f) => !f.includes('.DS_Store')).sort();

const { version } = JSON.parse(readFileSync('manifest.json', 'utf8'));
if (version !== JSON.parse(readFileSync('package.json', 'utf8')).version) throw new Error('manifest.json and package.json have different versions');
const out = `dist/coaster-${version}.zip`;
mkdirSync('dist', { recursive: true });
rmSync(out, { force: true });
execFileSync('zip', ['-X', '-9', '-q', out, ...files]);
const size = statSync(out).size;
console.log(`${out}: ${files.length} files, ${(size / 1e6).toFixed(2)} MB`);
if (size > LIMIT) throw new Error(`over the ${LIMIT / 1e6} MB limit`);
if (size > TARGET) console.warn(`over the ${TARGET / 1e6} MB target`);
