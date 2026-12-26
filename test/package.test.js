'use strict';
// Each store's package keeps its own browser's manifest keys and none of the other's.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

test('the packages for Chrome and Firefox', (t) => {
  if (spawnSync('zip', ['-v']).status !== 0) return t.skip('zip is not installed');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coaster-package-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(ROOT, dir, { recursive: true, filter: (f) => !/\/(\.git|dist|store|node_modules|test)(\/|$)/.test(f.slice(ROOT.length)) });
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, stdio: 'pipe' });
  const pack = () => execFileSync(process.execPath, ['scripts/package.mjs'], { cwd: dir, encoding: 'utf8' });
  const dist = () => fs.readdirSync(path.join(dir, 'dist')).sort();
  const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'version.js'), "self.COASTER_COMMIT = 'stale';\n");
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'x');

  pack();
  assert.deepEqual(dist(), [`coaster-${version}-chrome-draft.zip`, `coaster-${version}-firefox-draft.zip`], 'an untagged build looks like a release');

  git('tag', 'v' + version);
  const first = pack();
  const all = ['chrome', 'firefox', 'source'].map((s) => `coaster-${version}-${s}.zip`);
  assert.deepEqual(dist(), all);
  assert.equal(pack(), first, 'the same tag gave different bytes');

  const inside = (name, file) => execFileSync('unzip', ['-p', path.join(dir, 'dist', name), file], { encoding: 'utf8' });
  const chrome = JSON.parse(inside(all[0], 'manifest.json'));
  const firefox = JSON.parse(inside(all[1], 'manifest.json'));
  assert.deepEqual(chrome.background, { service_worker: 'background.js' });
  assert.equal(chrome.sidebar_action || chrome.browser_specific_settings, undefined);
  assert.ok(chrome.side_panel && chrome.permissions.includes('sidePanel'));
  assert.ok(firefox.background.scripts.length > 10 && !firefox.background.service_worker);
  assert.equal(firefox.side_panel || firefox.minimum_chrome_version, undefined);
  assert.ok(!firefox.permissions.includes('sidePanel'));
  assert.equal(firefox.browser_specific_settings.gecko.id, 'coaster@sidecar.top');
  assert.ok(inside(all[0], 'NOTICE').includes('nostr-tools'));
  // About says which commit a package was built from, whatever version.js the folder had.
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).slice(0, 8);
  for (const zip of all.slice(0, 2)) assert.ok(inside(zip, 'version.js').includes(`'${head}'`), zip);

  fs.appendFileSync(path.join(dir, 'ui.js'), '\n');
  pack();
  assert.ok(dist().every((f) => f.includes('-draft')), 'a package with uncommitted changes looks like a release');
});
