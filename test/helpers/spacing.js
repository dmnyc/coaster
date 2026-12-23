'use strict';
// For the spacing tests: words have room. No text sits against a control or a box, and no
// paragraph leaves a word or two alone on its last line. Measured on every screen at a sidebar's
// usual width.
const assert = require('node:assert/strict');
const { startWithSites, sleep, SK } = require('./sites.js');
const { pretendWallet } = require('./wallet.js');

const ROOM = 8; // px between text and a control above or below it
const LAST = 0.3; // the last line, as a share of the longest
const LOOK = `(() => {
  const top = document.querySelector('#approval:not([hidden])') || document.querySelector('#sheets .sheet:last-child') || document.querySelector('#app');
  const seen = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const box = (e) => e.getBoundingClientRect();
  const lines = (e) => { // the lines of text in an element, as [top, bottom, left, right]
    const out = []; const r = document.createRange(); r.selectNodeContents(e);
    for (const q of r.getClientRects()) { if (!q.width) continue; const l = out.find((o) => q.top < o[1] - 2 && q.bottom > o[0] + 2); if (l) { l[0] = Math.min(l[0], q.top); l[1] = Math.max(l[1], q.bottom); l[2] = Math.min(l[2], q.left); l[3] = Math.max(l[3], q.right); } else out.push([q.top, q.bottom, q.left, q.right]); }
    return out.sort((a, b) => a[0] - b[0]);
  };
  const controls = [...top.querySelectorAll('button:not(.link):not(.row-link):not(.item-main):not(.icon-btn), input:not([type=checkbox]):not([type=radio]), select, textarea, .choice, .joined, .block pre, .qr, .secret-text, .menu, .panel-box, .caution, .danger, .offer, .content, .bar, .wallet-line')].filter(seen);
  const out = [];
  for (const e of top.querySelectorAll('p, h1, h2, .hint, .note, .label, .block-label, .link, .who-sub, .check > span, .toggle-label, .row-link-label')) {
    if (!seen(e) || !e.textContent.trim() || e.closest('.sr-only, .sheet-head, .tabs')) continue;
    const ls = lines(e);
    if (!ls.length) continue;
    const pane = e.closest('.card-body, .card-foot'); // text scrolled out of its pane is not beside anything
    if (pane && (ls[ls.length - 1][1] > box(pane).bottom || ls[0][0] < box(pane).top)) continue;
    const words = e.textContent.trim().slice(0, 50);
    const t = [ls[0][0], ls[ls.length - 1][1]];
    for (const c of controls) {
      if (c.contains(e) || e.contains(c)) continue;
      const b = box(c);
      if (b.right <= ls[0][2] || b.left >= ls[0][3]) continue;
      const gap = b.top >= t[1] - 2 ? b.top - t[1] : t[0] >= b.bottom - 2 ? t[0] - b.bottom : null;
      if (gap !== null && gap < ${ROOM} - 0.5) out.push('tight ' + gap.toFixed(1) + ': ' + words);
    }
    if (ls.length > 1 && !e.matches('.who-sub')) {
      const w = ls.map((l) => l[3] - l[2]);
      if (w[w.length - 1] < Math.max(...w) * ${LAST}) out.push('alone: ' + words);
    }
  }
  // A button's label is one line.
  for (const e of top.querySelectorAll('button:not(.link, .row-link, .item-main, .choices *)')) {
    if (!seen(e) || [...e.childNodes].some((n) => n.nodeType === 1 && !n.matches('svg, .icon'))) continue;
    if (lines(e).length > 1) out.push('stacked label: ' + e.textContent.trim().slice(0, 50));
  }
  // No word broken in two, where the language has spaces between its words.
  if (!/^(ja|zh|ko|th)/.test(document.documentElement.lang)) {
    const walk = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const n = walk.currentNode;
      if (!seen(n.parentElement) || n.parentElement.closest('.mono, .content, .secret-text, .sr-only, option')) continue;
      for (const m of n.data.matchAll(/[\\p{L}\\p{M}]{4,30}/gu)) {
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        const tops = [...r.getClientRects()].map((q) => q.top);
        if (Math.max(...tops) - Math.min(...tops) > 8) out.push('broken: ' + m[0]);
      }
    }
  }
  // Nothing wider than the panel, and no words cut off inside a control.
  const panel = document.documentElement.clientWidth;
  for (const e of top.querySelectorAll('button, .label, .row-link-label, .check > span, h1, h2, p, .tabs, .tag')) {
    if (!seen(e) || e.closest('.sr-only') || getComputedStyle(e).textOverflow === 'ellipsis') continue;
    const b = box(e);
    if (b.left < -0.5 || b.right > panel + 0.5) out.push('outside: ' + e.textContent.trim().slice(0, 50));
    else if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth && !e.matches('.item-main, .pill')) out.push('cut: ' + e.textContent.trim().slice(0, 50));
  }
  return out;
})()`;
// Every piece of text and every spoken label on the page, for finding words nobody can translate.
const TEXTS = `(() => {
  const out = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) if (!w.currentNode.parentElement.closest('script, style') && w.currentNode.data.trim()) out.push(w.currentNode.data.trim());
  for (const e of document.querySelectorAll('[aria-label], [title], [placeholder], [alt]')) for (const a of ['aria-label', 'title', 'placeholder', 'alt']) if (e.getAttribute(a)) out.push(e.getAttribute(a));
  return out;
})()`;

// Two accounts and a site, then `visit` goes from screen to screen, calling look() on each.
// In another language the last lines are left to the browser, but every word still has to fit.
async function spacing(t, visit, { lang = 'en' } = {}) {
  const w = pretendWallet('0a'.repeat(32));
  let x;
  try { x = await startWithSites({ relayOptions: { onEvent: (e, r) => w.onEvent(e, r) } }); } catch (e) { if (e.skip) return t.skip(e.message); throw e; }
  t.after(() => x.close());
  await x.ok({ type: 'COASTER_ADD_ACCOUNT', secret: SK.bea, name: 'Bea' });
  await x.ok({ type: 'COASTER_SET_ACTIVE', pubkey: x.me });
  await x.ok({ type: 'COASTER_SET_SETTINGS', settings: { language: lang } });
  const one = await x.openPage('https://one.test/');
  await x.reload();
  const T = (words, params) => x.evaluate(`SidecarI18n.t(${JSON.stringify(words)}, ${JSON.stringify(params || {})})`);
  const press = x.press;
  x.press = async (label, within) => press(await T(label), within);
  await x.front();
  await x.signIn(one);
  await x.gone();
  await x.ok({ type: 'COASTER_SET_LEVEL', host: 'one.test', pubkey: x.me, level: 'trusted' });

  const found = [];
  const texts = new Set();
  const look = async (where) => {
    await sleep(250);
    for (const words of await x.evaluate(LOOK)) if (lang === 'en' || !words.startsWith('alone')) found.push(where + ' | ' + words);
    if (process.env.TEXTS) for (const s of await x.evaluate(TEXTS)) texts.add(s);
    if (process.env.SHOTS) await x.screenshot(process.env.SHOTS + where.replace(/[^a-z]+/gi, '-') + '.png', { width: 360, height: 640 });
  };
  const TOP = '#sheets .sheet:last-child';
  const rowNamed = async (label, within = TOP) => {
    const find = `[...document.querySelectorAll('${within} .row-link, ${within} .choices button, ${within} .stack button')].find((b) => b.textContent.startsWith(${JSON.stringify(label)}))`;
    await x.waitFor('!!' + find);
    await x.evaluate(find + '.click()');
  };
  const row = async (label, within) => rowNamed(await T(label), within);
  const back = () => x.evaluate(`document.querySelector('${TOP} :is(.sheet-head .icon-btn, .card-close)').click()`);
  const home = () => x.evaluate('CoasterUI.closeSheets()');
  const tap = async (find) => { await x.waitFor('!!' + find); await x.evaluate(find + '.click()'); };
  await x.size();
  await visit({ x, w, one, look, T, TOP, row, rowNamed, back, home, tap });
  if (process.env.TEXTS) require('node:fs').appendFileSync(process.env.TEXTS, [...texts].join('\n') + '\n');
  assert.deepEqual(found, []);
  assert.deepEqual(x.errors, []);
}
module.exports = { spacing };
