'use strict';
// The mark's circles meet at true tangents, and the files are the ones the numbers make.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const load = import('../scripts/icon.mjs');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' is not ' + b);

test('every join is tangent, at both sizes', async () => {
  const { geometry, TROUGH, CREST, FILES } = await load;
  for (const inset of Object.values(FILES)) {
    const g = geometry(inset);
    near(Math.hypot(TROUGH.x, TROUGH.y), g.inner - g.trough);
    near(Math.hypot(TROUGH.x - CREST.x, TROUGH.y - CREST.y), g.crest + g.trough);
    // Each touching point lies on both of its circles.
    near(Math.hypot(g.rim.x, g.rim.y), g.inner);
    near(Math.hypot(g.rim.x - TROUGH.x, g.rim.y - TROUGH.y), g.trough);
    near(Math.hypot(g.join.x - CREST.x, g.join.y - CREST.y), g.crest);
    near(Math.hypot(g.join.x - TROUGH.x, g.join.y - TROUGH.y), g.trough);
  }
});

test('the SVG files are the ones the script writes', async () => {
  const { svg, FILES } = await load;
  for (const [name, inset] of Object.entries(FILES)) {
    assert.equal(fs.readFileSync(path.join(__dirname, '..', 'icons', name), 'utf8'), svg(inset));
  }
});

test('the tile is the one the script writes', async () => {
  const { TILE } = await import('../scripts/tile.mjs');
  assert.equal(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'textures', 'penny-tile.svg'), 'utf8'), TILE);
});

test('the logo files are the ones the script writes', async () => {
  const { FILES } = await import('../scripts/logo.mjs');
  for (const [name, text] of Object.entries(FILES)) {
    assert.equal(fs.readFileSync(path.join(__dirname, '..', 'brand', name), 'utf8'), text);
  }
});
