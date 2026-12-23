// “Pay with Coaster”, on a page that is showing a Lightning invoice.
//
// Only on a site signed in with Coaster, and only for an invoice in something the person opened:
// a dialog, a wallet's own payment window, or beside its QR code. One lying in a feed is left
// alone. The invoice is read off the page and given to Coaster's worker, and nowhere else.
(function () {
  'use strict';
  const rt = chrome.runtime;
  function connected() {
    try { return !!(rt && rt.id); } catch (_) { return false; }
  }
  // After an update there may be two copies, as with content.js. The cut-off one leaves.
  try {
    if (typeof window.__coasterPayCard === 'function' && window.__coasterPayCard()) return;
  } catch (_) {}
  window.__coasterPayCard = connected;

  const LOOK_MS = 400;
  const SETTLE_MS = 600;
  const INVOICE = /ln(?:bc|tb)[0-9][a-z0-9]{40,}/i;
  const QR = 'canvas, img[alt*="qr" i], img[src*="qr" i], [class*="qr" i], [data-testid*="qr" i]';

  // ---- finding one ----
  const up = (el) => el.parentNode || el.host || null;
  const invoiceIn = (s) => { const m = INVOICE.exec(s || ''); return m ? m[0].toLowerCase() : ''; };

  // A window pinned over the page, by layout: not every dialog says that it is one.
  function overlay(el) {
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed') return false;
    const r = el.getBoundingClientRect();
    return Number(cs.zIndex) >= 10 || (r.width * r.height) / (innerWidth * innerHeight || 1) >= 0.25;
  }
  // Inside something the person opened: a dialog, an overlay, or Bitcoin Connect's window.
  function opened(el) {
    for (let node = el, hops = 0; node && hops < 24; node = up(node), hops++) {
      if (node.nodeType !== 1) continue;
      if (/^(bc|bci|wcm|w3m)-/i.test(node.tagName)) return true;
      if (/^(alert)?dialog$/.test(node.getAttribute('role') || '') || node.getAttribute('aria-modal') === 'true' || node.tagName === 'DIALOG') return true;
      if (overlay(node)) return true;
    }
    return false;
  }
  // A canvas is a QR code only in a dialog: feeds draw blurred pictures with them.
  const qrCodes = (root) => [...root.querySelectorAll(QR)].filter((q) => q.tagName !== 'CANVAS' || q.matches('[class*="qr" i], [data-testid*="qr" i]') || opened(q));
  // The few elements around `el`: a payment box, and never the page or a whole feed.
  function* around(el, hops) {
    for (let node = el; node && hops > 0; node = up(node), hops--) {
      if (node.nodeType !== 1) continue;
      if (/^(BODY|HTML|MAIN|ARTICLE|SECTION)$/.test(node.tagName) || node.querySelectorAll('*').length > 60) return;
      yield node;
    }
  }
  const asked = (el) => {
    if (opened(el)) return true;
    for (const node of around(el, 5)) if (qrCodes(node).length) return true;
    return false;
  };

  function find() {
    const roots = [document]; // and every open shadow root: payment windows are often made of them
    for (let i = 0; i < roots.length && i < 2000; i++) {
      for (const el of roots[i].querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
    }
    for (const root of roots) {
      for (const el of root.querySelectorAll('bc-payment[invoice], a[href^="lightning:" i], input, textarea')) {
        const invoice = invoiceIn(el.getAttribute('invoice') || el.getAttribute('href') || el.value);
        if (invoice && asked(el)) return invoice;
      }
    }
    for (const root of roots) {
      for (const qr of qrCodes(root)) {
        for (const node of around(qr, 6)) {
          const invoice = invoiceIn(node.innerText || node.textContent);
          if (invoice) return invoice;
        }
      }
    }
    return '';
  }

  // ---- drawing ----
  // In a closed shadow root, where the page can neither read it nor press its buttons.
  const MODES = {
    dimmed: { bg: '#1b130d', glow: 'radial-gradient(130% 100% at 90% 105%, rgb(232 128 46 / .28), transparent 70%)', line: '#48372a', text: '#f8ebda', muted: '#d5c3af', accent: '#ea772f', press: '#f08c4c', on: '#18181b', error: '#ffa394', name: '#fff', logo: '#ea772f' },
    blackout: { bg: '#000', glow: 'none', line: '#222', text: '#7b7b7b', muted: '#7b7b7b', accent: '#7b7b7b', press: '#8c8c8c', on: '#000', error: '#7b7b7b', name: '#7b7b7b', logo: '#7b7b7b' },
  };
  const css = (c) => `
    :host { all: initial; color-scheme: dark; }
    * { box-sizing: border-box; margin: 0; }
    .over, .note { position: fixed; z-index: 2147483647; font: 400 14px/1.5 Manrope, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: ${c.text}; pointer-events: auto; }
    .card:focus { outline: none; }
    .over { inset: 0; display: grid; place-items: center; padding: 24px; background: rgb(8 5 3 / .62); backdrop-filter: blur(4px); animation: in .18s ease; }
    .card { width: 100%; max-width: 340px; max-height: 100%; overflow: auto; padding: 28px 24px 20px; border: 1px solid ${c.line}; border-radius: 20px; background: ${c.glow}, ${c.bg}; background-color: ${c.bg}; box-shadow: 0 24px 70px rgb(0 0 0 / .6); text-align: center; animation: rise .22s cubic-bezier(.2,.8,.2,1); }
    svg { display: block; }
    .logo { height: 30px; margin: 0 auto 22px; }
    .ask, .where, .memo, .status { color: ${c.muted}; font-size: 13px; text-wrap: balance; overflow-wrap: anywhere; }
    .total { margin: 4px 0; font-size: 16px; font-weight: 600; }
    .total b { font-size: 40px; line-height: 1.15; font-weight: 700; }
    .memo { margin: 8px 0; color: ${c.text}; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
    .status { margin-top: 12px; } .status.bad { color: ${c.error}; } .status:empty { display: none; }
    button { font: inherit; cursor: pointer; border: 0; border-radius: 12px; }
    button:focus-visible, input:focus-visible { outline: 2px solid ${c.text}; outline-offset: 2px; }
    .pay { width: 100%; min-height: 48px; margin-top: 22px; padding: 10px 16px; background: ${c.accent}; color: ${c.on}; font-size: 15px; font-weight: 700; }
    .pay:hover { background: ${c.press}; }
    .pay:disabled { background: none; color: ${c.text}; cursor: default; }
    .no { width: 100%; min-height: 44px; margin-top: 6px; background: none; color: ${c.muted}; }
    .no:hover { color: ${c.text}; }
    label { display: flex; align-items: center; justify-content: center; gap: 8px; margin-top: 10px; padding-top: 16px; border-top: 1px solid ${c.line}; color: ${c.muted}; font-size: 13px; cursor: pointer; }
    input { width: 16px; height: 16px; accent-color: ${c.accent}; }
    [hidden] { display: none !important; }
    .note { inset-block-end: 20px; inset-inline-end: 20px; display: flex; align-items: center; gap: 10px; max-width: calc(100vw - 40px); padding: 8px 8px 8px 14px; border: 1px solid ${c.line}; border-radius: 14px; background: ${c.bg}; box-shadow: 0 10px 34px rgb(0 0 0 / .5); font-weight: 600; animation: rise .22s ease; }
    .note[dir="rtl"] { padding: 8px 14px 8px 8px; }
    .note svg { width: 22px; height: 22px; flex: none; }
    .note.going svg { animation: turn 1.4s linear infinite; }
    .note button { width: 32px; height: 32px; background: none; color: ${c.muted}; font-size: 20px; line-height: 1; }
    @keyframes in { from { opacity: 0; } }
    @keyframes rise { from { opacity: 0; transform: translateY(10px); } }
    @keyframes turn { to { transform: rotate(1turn); } }
    @media (prefers-reduced-motion: reduce) { * { animation: none !important; } }`;

  // brand/logo-horizontal-on-dark.svg: the ring, then the name.
  const RING = 'M0 240a240 240 0 1 0 480 0a240 240 0 1 0 -480 0ZM135.368 433.526A220 220 0 1 1 433.526 135.368A80 80 0 0 1 368.902 253.209A125 125 0 0 0 253.209 368.902A80 80 0 0 1 135.368 433.526Z';
  const NAME = 'M60.51 121.71Q47.49 121.71 36.43 117Q25.37 112.29 17.14 103.8Q8.91 95.31 4.46 84.09Q0 72.86 0 60Q0 47.14 4.46 35.91Q8.91 24.69 17.14 16.29Q25.37 7.89 36.43 3.09Q47.49 -1.71 60.51 -1.71Q75.09 -1.71 85.71 3.09Q96.34 7.89 104.57 16.11L91.2 29.49Q85.89 23.66 78.26 20.4Q70.63 17.14 60.51 17.14Q51.6 17.14 44.23 20.23Q36.86 23.31 31.46 29.06Q26.06 34.8 23.14 42.69Q20.23 50.57 20.23 60Q20.23 69.43 23.14 77.31Q26.06 85.2 31.46 90.94Q36.86 96.69 44.23 99.77Q51.6 102.86 60.51 102.86Q71.49 102.86 79.11 99.51Q86.74 96.17 92.06 90.34L105.43 103.71Q97.2 112.11 86.06 116.91Q74.91 121.71 60.51 121.71ZM213.49 121.71Q200.63 121.71 189.49 116.91Q178.34 112.11 169.94 103.63Q161.54 95.14 156.83 83.91Q152.11 72.69 152.11 59.83Q152.11 46.97 156.83 35.83Q161.54 24.69 169.86 16.2Q178.17 7.71 189.23 3Q200.29 -1.71 213.14 -1.71Q226 -1.71 237.06 3Q248.11 7.71 256.51 16.2Q264.91 24.69 269.63 35.91Q274.34 47.14 274.34 60Q274.34 72.86 269.63 84.09Q264.91 95.31 256.6 103.71Q248.29 112.11 237.23 116.91Q226.17 121.71 213.49 121.71ZM213.14 102.86Q225.31 102.86 234.49 97.37Q243.66 91.89 248.89 82.2Q254.11 72.51 254.11 59.83Q254.11 50.4 251.11 42.6Q248.11 34.8 242.63 29.06Q237.14 23.31 229.69 20.23Q222.23 17.14 213.14 17.14Q201.14 17.14 191.97 22.54Q182.8 27.94 177.57 37.54Q172.34 47.14 172.34 59.83Q172.34 69.26 175.34 77.23Q178.34 85.2 183.74 90.86Q189.14 96.51 196.69 99.69Q204.23 102.86 213.14 102.86ZM316.91 120 366.29 0H380L429.03 120H407.77L369.37 22.8H376.57L337.83 120ZM341.26 96.86V79.71H404.86V96.86ZM515.49 121.71Q501.26 121.71 491.31 116.57Q481.37 111.43 473.49 101.49L486.86 88.11Q491.83 95.31 498.69 99.34Q505.54 103.37 516.17 103.37Q526.11 103.37 532.03 99.26Q537.94 95.14 537.94 87.94Q537.94 81.94 534.86 78.17Q531.77 74.4 526.71 71.91Q521.66 69.43 515.57 67.46Q509.49 65.49 503.4 63Q497.31 60.51 492.26 56.74Q487.2 52.97 484.11 46.97Q481.03 40.97 481.03 31.71Q481.03 21.09 486.26 13.63Q491.49 6.17 500.4 2.23Q509.31 -1.71 520.29 -1.71Q532.11 -1.71 541.46 2.91Q550.8 7.54 556.63 14.74L543.26 28.11Q538.11 22.29 532.54 19.46Q526.97 16.63 519.77 16.63Q510.86 16.63 505.8 20.23Q500.74 23.83 500.74 30.34Q500.74 35.83 503.83 39.17Q506.91 42.51 511.97 44.83Q517.03 47.14 523.11 49.2Q529.2 51.26 535.29 53.83Q541.37 56.4 546.43 60.43Q551.49 64.46 554.57 70.8Q557.66 77.14 557.66 86.74Q557.66 102.86 546.26 112.29Q534.86 121.71 515.49 121.71ZM642.4 120V3.43H662.11V120ZM603.31 18V0H701.2V18ZM758.34 120V0H778.06V120ZM771.89 120V102H839.09V120ZM771.89 67.37V50.06H833.26V67.37ZM771.89 18V0H838.23V18ZM913.03 69.09V52.8H943.37Q952.46 52.8 957.51 48.09Q962.57 43.37 962.57 34.97Q962.57 27.43 957.6 22.29Q952.63 17.14 943.54 17.14H913.03V0H944.4Q955.71 0 964.29 4.54Q972.86 9.09 977.57 16.89Q982.29 24.69 982.29 34.63Q982.29 45.09 977.57 52.8Q972.86 60.51 964.29 64.8Q955.71 69.09 944.4 69.09ZM899.49 120V0H919.2V120ZM965.31 120 923.31 67.89 941.66 61.2 990.17 120Z';
  function h(tag, props, ...children) {
    const [name, ...classes] = tag.split('.');
    const el = document.createElement(name);
    if (classes.length) el.className = classes.join(' ');
    for (const [k, v] of Object.entries(props || {})) {
      if (typeof v === 'function') el.addEventListener(k, v);
      else el.setAttribute(k, v);
    }
    el.append(...children.filter((x) => x != null));
    return el;
  }
  function logo(c, whole) {
    const make = (name, attrs) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', name);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      return el;
    };
    const svg = make('svg', { viewBox: whole ? '0 0 1590.17 480' : '0 0 480 480', 'aria-hidden': 'true', ...(whole ? { class: 'logo' } : {}) });
    svg.append(make('path', { fill: c.logo, 'fill-rule': 'evenodd', d: RING }));
    if (whole) svg.append(make('path', { fill: c.name, transform: 'translate(600 180)', d: NAME }));
    return svg;
  }

  // What is up: { invoice, step: 'ask' | 'waiting' | 'sending' | 'done', host, ... }, or null.
  let now = null;
  const closed = new Set(); // invoices paid or put away: not offered again on this page

  function clear() {
    if (now) { now.host.remove(); removeEventListener('keydown', now.key, true); }
    now = null;
  }
  function mount(invoice, offer, step, inner, key) {
    clear();
    const c = MODES[offer.mode] || MODES.dimmed;
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    root.append(h('style', null, css(c)), inner(c));
    // A press on the card is not a press on the page: a dialog under it would take it as one
    // outside, and close.
    for (const type of ['pointerdown', 'mousedown', 'touchstart', 'click', 'focusin', 'keydown']) host.addEventListener(type, (e) => e.stopPropagation());
    now = { invoice, offer, step, host, key: key || (() => {}) };
    addEventListener('keydown', now.key, true);
    document.documentElement.append(host);
  }

  // `problem`: { text, again } when a payment has just failed.
  function drawCard(invoice, offer, problem) {
    const w = offer.words;
    const away = () => { if (now && now.step === 'waiting') return; closed.add(invoice); clear(); };
    // It appears by itself, so a press meant for the page must not land on it: the same pause as
    // an approval card's.
    const ready = Date.now() + SETTLE_MS;
    const [before, after = ''] = w.total.split(offer.amount);
    const status = h('p.status' + (problem ? '.bad' : ''), { role: 'status' }, problem ? problem.text : '');
    const pay = h('button.pay', { type: 'button', click: (e) => {
      if (!e.isTrusted || !now || now.step === 'waiting' || Date.now() < ready) return;
      now.step = 'waiting'; // the card stays, over the page's own ways to pay this invoice
      pay.disabled = true;
      pay.textContent = w.confirm;
      status.className = 'status';
      status.textContent = w.waiting;
      no.hidden = never.hidden = true;
      ask({ type: 'COASTER_PAY_PAGE_INVOICE', invoice, visible: true }, (r) => {
        if (!r || !r.ok) drawCard(invoice, offer, { text: (r && r.error) || 'Coaster was updated. Reload this page to pay.' });
      });
    } }, problem ? w.again : w.pay);
    pay.hidden = !!problem && !problem.again;
    const no = h('button.no', { type: 'button', click: away }, problem && !problem.again ? w.close : w.no);
    const never = h('label', null, h('input', { type: 'checkbox', change: (e) => {
      if (!e.isTrusted) return;
      ask({ type: 'COASTER_HIDE_PAY_CARD' });
      stopped = true;
      clear();
    } }), w.never);
    never.hidden = !!problem;
    let card;
    mount(invoice, offer, 'ask', (c) => {
      card = h('div.card', { role: 'dialog', tabindex: '-1', 'aria-modal': 'true', 'aria-label': w.pay, dir: offer.dir },
        logo(c, true),
        h('p.ask', null, w.ask),
        h('p.total', null, before, h('b', null, offer.amount), after),
        offer.memo ? h('p.memo', { dir: 'auto' }, offer.memo) : null,
        h('p.where', null, w.where),
        pay, status, no, never);
      return h('div.over', { click: (e) => { if (e.target === e.currentTarget) away(); } }, card);
    }, (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      away();
    });
    card.focus({ preventScroll: true }); // the card, never Pay: Enter may still be on its way to the page
  }

  // From the moment it is sent there is nothing left to decide, so it moves out of the way.
  function drawNote(invoice, offer, paid) {
    const text = h('span', null, paid ? offer.words.paid : offer.words.sending);
    mount(invoice, offer, paid ? 'done' : 'sending', (c) =>
      h('div.note' + (paid ? '' : '.going'), { role: 'status', dir: offer.dir }, logo(c, false), text,
        h('button', { type: 'button', 'aria-label': offer.words.close, click: clear }, '×')));
  }

  // ---- when ----
  function ask(message, then) {
    try {
      rt.sendMessage(message, (r) => { const lost = rt.lastError; if (then) then(lost ? null : r); });
    } catch (_) { if (then) then(null); }
  }

  let stopped = false;     // turned off from the card
  let watcher = null;
  let timer = null;
  let asking = '';         // the invoice the worker is being asked about
  const declined = new Set(); // it said no: asked again when the person comes back to the page

  function look() {
    timer = null;
    if (!connected()) { if (watcher) watcher.disconnect(); if (now && now.step === 'ask') clear(); return; }
    if (stopped || (now && now.step !== 'ask')) return;
    const invoice = find();
    if (now && now.invoice !== invoice) clear();
    if (!invoice || now || asking === invoice || closed.has(invoice) || declined.has(invoice)) return;
    asking = invoice;
    ask({ type: 'COASTER_PAY_OFFER', invoice }, (r) => {
      asking = '';
      if (!r || !r.ok || !r.result) { declined.add(invoice); return; }
      if (!now && !stopped && find() === invoice) drawCard(invoice, r.result);
    });
  }
  const soon = () => { if (!timer) timer = setTimeout(look, LOOK_MS); };

  // Nothing on the page is looked at until this site is one Coaster is signed in to.
  function begin() {
    if (watcher || !connected()) return;
    ask({ type: 'COASTER_PAY_OFFER' }, (r) => {
      if (watcher || !r || !r.ok || !r.result) return;
      watcher = new MutationObserver(soon);
      watcher.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['invoice', 'href', 'open'] });
      soon();
    });
  }
  begin();
  addEventListener('focus', () => { declined.clear(); stopped = false; if (watcher) soon(); else begin(); });
  // A sign-in just answered on this page. The page could send this itself, and gets nothing by it.
  addEventListener('message', (e) => {
    if (!watcher && e.source === window && e.data && e.data.ext === 'coaster' && e.data.kind === 'response' && e.data.scope === 'nostr') setTimeout(begin, 300);
  });

  rt.onMessage.addListener((msg) => {
    if (!msg || msg.type !== 'COASTER_EVENT' || msg.event !== 'pagePay') return;
    const mine = now && now.invoice === msg.invoice;
    if (msg.step === 'paid') {
      closed.add(msg.invoice);
      // The page's own payment window cannot know: tell it, by way of nostr-provider.js.
      window.postMessage({ ext: 'coaster', kind: 'settled', invoice: msg.invoice, preimage: msg.preimage || '' }, '*');
    }
    if (!mine) return;
    const { offer } = now;
    if (msg.step === 'sending') drawNote(msg.invoice, offer, false);
    else if (msg.step === 'paid') {
      drawNote(msg.invoice, offer, true);
      const shown = now;
      setTimeout(() => { if (now === shown) clear(); }, 2500);
    } else if (msg.step === 'refused') { closed.add(msg.invoice); clear(); }
    else if (msg.step === 'failed') drawCard(msg.invoice, offer, { text: msg.text, again: msg.again === true });
  });
})();
