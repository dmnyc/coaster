// The files this extension shares with Sidecar, and whether they still match.
//
//   node scripts/core.mjs check                        local files against core-sources.json
//   node scripts/core.mjs compare <sidecar> [ref]      local files against a Sidecar commit
//   node scripts/core.mjs update  <sidecar> [ref]      copy them again and record the commit
//
// `ref` defaults to origin/main. Reads committed files only, never Sidecar's working tree.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LIST = join(ROOT, 'core-sources.json');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const git = (repo, ...args) => execFileSync('git', ['-C', repo, ...args], { maxBuffer: 64 * 1024 * 1024 });

const [mode = 'check', repo, ref = 'origin/main'] = process.argv.slice(2);
const list = JSON.parse(readFileSync(LIST, 'utf8'));
const names = Object.keys(list.files);

if (mode === 'check') {
  const bad = names.filter((f) => !existsSync(join(ROOT, f)) || sha(readFileSync(join(ROOT, f))) !== list.files[f]);
  for (const f of bad) console.error('edited or missing here: ' + f);
  process.exit(bad.length ? 1 : 0);
}
if (!['compare', 'update'].includes(mode) || !repo) {
  console.error('Usage: node scripts/core.mjs check | compare <sidecar> [ref] | update <sidecar> [ref]');
  process.exit(2);
}

const commit = git(repo, 'rev-parse', '--verify', ref + '^{commit}').toString().trim();
// Read every file before writing any, so a missing one cannot leave a half-updated set.
const theirs = new Map(names.map((f) => [f, git(repo, 'show', commit + ':' + f)]));
if (mode === 'compare') {
  const differ = names.filter((f) => sha(theirs.get(f)) !== sha(readFileSync(join(ROOT, f))));
  for (const f of differ) console.log('differs: ' + f);
  console.log(differ.length + ' of ' + names.length + ' shared files differ from Sidecar ' + commit.slice(0, 8));
  process.exit(differ.length ? 1 : 0);
}
for (const f of names) {
  writeFileSync(join(ROOT, f), theirs.get(f));
  list.files[f] = sha(theirs.get(f));
}
list.commit = commit;
writeFileSync(LIST, JSON.stringify(list, null, 2) + '\n');
console.log('Copied ' + names.length + ' files from Sidecar ' + commit.slice(0, 8));
