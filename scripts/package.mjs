// Builds the store packages from the files the extension uses, and refuses one that has grown past
// the limit: being small is the point of it.
//
//   npm run package
//
// On a clean checkout of the tag v<version> it writes to dist/:
//   coaster-<version>-chrome.zip    Chrome Web Store
//   coaster-<version>-firefox.zip   addons.mozilla.org
//   coaster-<version>-source.zip    the repository at the tag, for Mozilla's reviewers
// Anything else is a draft: the first two only, with "-draft" in their names, never to be uploaded.
//
// The repository's manifest.json holds both browsers' keys, so the folder loads unpacked in either.
// Each package keeps its own browser's, and version.js is written with the commit, for About. No other file is changed. Files are stamped with the
// commit's date and added in sorted order, so a tag gives the same bytes on every machine.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { versionFile } from './stamp-version.mjs';

const TARGET = 1.2e6;
// Coaster stays small enough to fit on a floppy disk: 1,457,664 bytes once formatted, less about 70 KB for the
// signature Mozilla adds to the Firefox package. Never raise this; take something out instead.
const LIMIT = 1457664 - 70000;
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

const files = [
  'manifest.json', 'LICENSE', 'NOTICE', 'version.js',
  ...readdirSync('.').filter((f) => /\.(js|html|css)$/.test(f) && f !== 'version.js'),
  ...['icons', 'fonts', 'textures', 'pictures', 'locales'].flatMap((d) => readdirSync(d).map((f) => d + '/' + f)),
  ...readdirSync('_locales').filter((l) => !l.startsWith('.')).map((l) => `_locales/${l}/messages.json`),
].filter((f) => !f.includes('.DS_Store')).sort();

const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
const { version } = manifest;
if (version !== JSON.parse(readFileSync('package.json', 'utf8')).version) throw new Error('manifest.json and package.json have different versions');

export function manifestFor(browser, whole) {
  const m = structuredClone(whole);
  if (browser === 'chrome') {
    delete m.sidebar_action;
    delete m.browser_specific_settings;
    delete m.background.scripts;
  } else {
    delete m.side_panel;
    delete m.minimum_chrome_version;
    delete m.background.service_worker;
    m.permissions = m.permissions.filter((p) => p !== 'sidePanel');
  }
  return m;
}

const why = [];
const changed = !!git('status', '--porcelain');
if (changed) why.push('uncommitted changes');
let tagged = '';
try { tagged = git('rev-parse', `refs/tags/v${version}^{commit}`); } catch (_) {}
if (tagged !== git('rev-parse', 'HEAD')) why.push(`HEAD is not tagged v${version}`);
const draft = why.length ? '-draft' : '';
const commit = git('rev-parse', 'HEAD').slice(0, 8) + (changed ? '+' : '');
const when = new Date(git('log', '-1', '--format=%cI'));

mkdirSync('dist', { recursive: true });
for (const f of readdirSync('dist')) if (f.startsWith(`coaster-${version}`) || f.endsWith('-draft.zip')) rmSync(join('dist', f));
const report = (out, count) => {
  const bytes = readFileSync(out);
  console.log(`${out}: ${count ? count + ' files, ' : ''}${(bytes.length / 1e6).toFixed(2)} MB\n  sha256 ${createHash('sha256').update(bytes).digest('hex')}`);
};

// zip records local time, so the time zone is fixed too.
const zip = (stage, out, names) => execFileSync('zip', ['-X', '-9', '-q', resolve(out), ...names], { cwd: stage, env: { ...process.env, TZ: 'UTC' } });
for (const browser of ['chrome', 'firefox']) {
  const stage = mkdtempSync(join(tmpdir(), 'coaster-package-'));
  for (const f of files) {
    mkdirSync(dirname(join(stage, f)), { recursive: true });
    if (f === 'manifest.json') writeFileSync(join(stage, f), JSON.stringify(manifestFor(browser, manifest), null, 2) + '\n');
    else if (f === 'version.js') writeFileSync(join(stage, f), versionFile(commit));
    else cpSync(f, join(stage, f));
    utimesSync(join(stage, f), when, when);
  }
  const out = `dist/coaster-${version}-${browser}${draft}.zip`;
  zip(stage, out, files);
  rmSync(stage, { recursive: true });
  report(out, files.length);
  const { size } = statSync(out);
  if (size > LIMIT) throw new Error(`${size} bytes: with its signature, it would not fit on a floppy disk`);
  if (size > TARGET) console.warn(`over the ${TARGET / 1e6} MB target`);
}
if (draft) console.log('Drafts, not for upload: ' + why.join(', '));
else {
  const out = `dist/coaster-${version}-source.zip`;
  execFileSync('git', ['archive', '--format=zip', '-9', `--prefix=coaster-${version}/`, '-o', out, `v${version}`]);
  report(out);
}
