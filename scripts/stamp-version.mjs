// Writes version.js, so About can say which commit a folder loaded unpacked is at. Git ignores it.
//   node scripts/stamp-version.mjs
// A "+" means the folder had uncommitted changes. scripts/package.mjs writes its own.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const versionFile = (commit) => `// Written by scripts/. Do not edit.\nself.COASTER_COMMIT = '${commit}';\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const commit = git('rev-parse', 'HEAD').slice(0, 8) + (git('status', '--porcelain', '--untracked-files=no') ? '+' : '');
  writeFileSync(new URL('../version.js', import.meta.url), versionFile(commit));
  console.log('version.js: ' + commit);
}
