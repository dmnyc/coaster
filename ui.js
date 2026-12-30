// Shared by every page of the extension: building elements, talking to the worker, and the few
// pieces drawn in more than one place.
//
// Text always arrives through textContent. Names, notes and invoices are written by strangers,
// so nothing here takes markup.
(function () {
  'use strict';
  const I18N = self.SidecarI18n;
  const { t, tn, tSec } = I18N;

  // h('button.primary', { onclick }, 'Save', icon)
  function h(tag, props, ...children) {
    const [name, ...classes] = tag.split('.');
    const el = document.createElement(name || 'div');
    if (classes.length) el.className = classes.join(' ');
    if (name === 'button') el.type = 'button';
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k in el && k !== 'list') el[k] = v;
      else el.setAttribute(k, v);
    }
    el.append(...children.flat().filter((c) => c != null && c !== false));
    return el;
  }

  const PATHS = {
    accounts: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
    unlock: 'M5 11h14a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1M8 11V7a4 4 0 0 1 7.9-.8',
    info: 'M21 12a9 9 0 1 0-18 0 9 9 0 0 0 18 0M12 11v5M12 8h.01',
    lock: 'M5 11h14a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1M8 11V7a4 4 0 0 1 8 0v4',
    sliders: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4M8 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
    chevron: 'M6 9l6 6 6-6',
    next: 'M9 6l6 6-6 6',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    back: 'M15 6l-6 6 6 6',
    check: 'M20 6L9 17l-5-5',
    plus: 'M12 5v14M5 12h14',
    away: 'M7 17L17 7M8 7h9v9',
    arrive: 'M17 7L7 17M16 17H7V8',
    qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM20 14v2M14 20h2M18 18h2v2h-2z',
    close: 'M18 6L6 18M6 6l12 12',
    sparkle: 'M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z',
    download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
    copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
    eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
    eyeOff: 'M4 4l16 16M10 5.2A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3 3.8M6.5 6.6A16 16 0 0 0 2 12s4 7 10 7a10 10 0 0 0 5-1.4',
    warn: 'M12 9v4M12 17h.01M10.3 3.9L2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0',
    up: 'M12 19V5M6 11l6-6 6 6',
    down: 'M12 5v14M6 13l6 6 6-6',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
    refresh: 'M23 4v6h-6M20.49 15a9 9 0 1 1-2.12-9.36L23 10', // Sidecar's: its arrowhead stays open when small and thick
    // What an activity row did: Sidecar's drawings, so the two lists read alike.
    feather: 'M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5zM16 8L2 22M17.5 15L9 15',
    userCheck: 'M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M12.5 7a4 4 0 1 0 -8 0 4 4 0 0 0 8 0M17 11L19 13 23 9',
    mail: 'M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2zM22 6L12 13 2 6',
    repeat: 'M17 1L21 5 17 9M3 11V9a4 4 0 0 1 4-4h14M7 23L3 19 7 15M21 13v2a4 4 0 0 1-4 4H3',
    heart: 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z',
    award: 'M19 8a7 7 0 1 0 -14 0 7 7 0 0 0 14 0M8.21 13.89L7 23 12 20 17 23 15.79 13.88',
    barChart: 'M12 20L12 10M18 20L18 4M6 20L6 16',
    messageCircle: 'M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z',
    fileText: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2L14 8 20 8M16 13L8 13M16 17L8 17M10 9L9 9 8 9',
    pin: 'M12 17v5M9 10.76V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v6.76a2 2 0 0 0 .59 1.42l1.12 1.12A2 2 0 0 1 18 14.59V16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-1.41a2 2 0 0 1 .29-1.29l1.12-1.12A2 2 0 0 0 9 10.76Z',
    key: 'M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4',
    // With the key, what a site wants to read: a wallet connection, a remote signer's, a recovery phrase.
    wallet: 'M21 12V7H5a2 2 0 0 1 0-4h14v4M3 5v14a2 2 0 0 0 2 2h16v-5M18 12a2 2 0 0 0 0 4h4v-4Z',
    link: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
    list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
    zap: 'M13 2L3 14 12 14 11 22 21 10 12 10 13 2z',
    highlighter: 'M3 19h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4M12.5 5.5l4 4M4.5 13.5l4 4M21 15v4h-8l4 -4l4 0',
    message: 'M12 3C6.5 3 2 6.75 2 11.25c0 2.3 1.18 4.38 3.07 5.86L4 21.5l4.66-2.06c1.05.27 2.17.41 3.34.41 5.5 0 10-3.75 10-8.6S17.5 3 12 3z',
    userX: 'M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M12.5 7a4 4 0 1 0 -8 0 4 4 0 0 0 8 0M18 8L23 13M23 8L18 13',
    wifi: 'M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20L12.01 20',
    flower: 'M56.88,15.79c-3.15-5.5-10.05-7.56-15.71-4.71C40.66,4.48,34.9-.47,28.29.04c-5.9.45-10.6,5.14-11.05,11.05-5.96-2.89-13.14-.41-16.03,5.56-2.6,5.35-.88,11.8,4.03,15.15-5.42,3.82-6.72,11.3-2.9,16.72,3.33,4.73,9.57,6.41,14.83,3.99.51,6.61,6.27,11.55,12.88,11.05,5.9-.45,10.6-5.14,11.05-11.05,5.96,2.89,13.14.41,16.03-5.56,2.6-5.35.88-11.8-4.03-15.15,5.29-3.5,6.95-10.51,3.78-16ZM37.28,24.68c.91-3.41,3.14-6.32,6.2-8.08.91-.53,1.95-.81,3-.81,3.31,0,6,2.68,6.01,5.99,0,2.15-1.14,4.13-3.01,5.21-3.06,1.77-6.69,2.24-10.1,1.33l-2.87-.77.77-2.87ZM21.05,38.9c-.91,3.41-3.14,6.32-6.2,8.08-.91.53-1.95.81-3,.81-3.31,0-6-2.68-6.01-5.99,0-2.15,1.14-4.13,3.01-5.21,3.06-1.77,6.69-2.24,10.1-1.33l2.87.77-.77,2.87ZM18.95,28.31c-3.41.91-7.04.44-10.1-1.33-2.87-1.65-3.86-5.32-2.2-8.19,0,0,0,0,0,0,1.07-1.86,3.06-3,5.21-3,1.05,0,2.09.28,3,.81,3.06,1.76,5.29,4.67,6.2,8.08l.77,2.87-2.88.77ZM29.17,57.79c-3.31,0-6-2.69-6-6,0-3.53,1.4-6.92,3.9-9.41l2.1-2.1,2.1,2.1c2.5,2.49,3.91,5.88,3.9,9.41,0,3.31-2.69,6-6,6ZM25.17,31.79c0-2.21,1.79-4,4-4s4,1.79,4,4-1.79,4-4,4-4-1.79-4-4ZM31.27,21.2l-2.1,2.1-2.1-2.1c-2.5-2.49-3.91-5.88-3.9-9.41,0-3.31,2.69-6,6-6s6,2.69,6,6c0,3.53-1.4,6.92-3.9,9.41ZM51.69,44.79c-1.07,1.86-3.06,3-5.21,3-1.05,0-2.09-.28-3-.81-3.06-1.76-5.29-4.67-6.2-8.08l-.77-2.87,2.87-.77c3.41-.91,7.04-.44,10.1,1.33,2.87,1.65,3.86,5.32,2.2,8.19,0,0,0,0,0,0h.01Z',
    tower: 'M13.6 6a1.6 1.6 0 1 0 -3.2 0 1.6 1.6 0 0 0 3.2 0M10.6 9.4 7 22M13.4 9.4 17 22M9.2 15h5.6M8.1 4a6 6 0 0 0 0 8M15.9 4a6 6 0 0 1 0 8M5.2 1.6a9.6 9.6 0 0 0 0 12.8M18.8 1.6a9.6 9.6 0 0 1 0 12.8',
    share: 'M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6L12 2 8 6M12 2L12 15',
    globe: 'M22 12a10 10 0 1 0 -20 0 10 10 0 0 0 20 0M2 12L22 12M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z',
    bookmark: 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z',
  };
  function icon(name) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', name === 'flower' ? '-7.09 -4.54 72.68 72.68' : '0 0 24 24'); // Blossom's mark, in its own units
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'icon icon-' + name);
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', PATHS[name]);
    svg.append(p);
    return svg;
  }
  const iconButton = (name, label, onclick, cls) =>
    h('button.icon-btn' + (cls ? '.' + cls : ''), { onclick, title: label, 'aria-label': label }, icon(name));

  // ---- the worker ----
  const SEND_TIMEOUT_MS = 90000; // longer than a payment may take to confirm
  function send(type, fields) {
    return new Promise((resolve, reject) => {
      // No answer about a payment is not a no.
      const silence = () => (type === 'COASTER_WALLET_PAY' ? Object.assign(new Error('No answer'), { key: 'unknown-outcome' }) : new Error(t('Coaster did not answer. Try again.')));
      const timer = setTimeout(() => reject(silence()), SEND_TIMEOUT_MS);
      chrome.runtime.sendMessage({ ...fields, type }, (r) => {
        clearTimeout(timer);
        const err = chrome.runtime.lastError;
        if (err || !r) { reject(silence()); return; }
        if (r.ok) { resolve(r.result); return; }
        reject(Object.assign(new Error(r.error || t('Something went wrong')), { key: r.errorKey, params: r.errorParams }));
      });
    });
  }

  // An error as a sentence for the person. The worker's are English, for the sites that read
  // them; the ones that carry a key are written again here. The shared i18n.js says "Sidecar"
  // in two of its own, until it can be told this product's name.
  function errorText(e) {
    const p = (e && e.params) || {};
    switch (e && e.key) {
      case 'bad-connection': return t('That is not a wallet connection. It starts with nostr+walletconnect://');
      case 'primal': return t('Primal’s connection only works in Primal’s own apps. Use one from another wallet.');
      case 'rizful-code': return t('Rizful did not accept that code. Get a new one and try again.');
      case 'rizful-unreachable': return t('Rizful did not answer. Try again later.');
      case 'rizful-answer': return t('Rizful did not return a wallet connection.');
      case 'no-relay': return tSec('Could not reach the wallet’s relay. Try again in a minute.');
      case 'no-answer': return tSec('The wallet did not answer. Check that it is online.');
      case 'backup-unreadable': return tSec('The backup could not be read.');
      case 'address-bad':
      case 'address-missing': return t('That Lightning address was not found.');
      case 'address-unreachable': return t('That Lightning address did not answer. Try again later.');
      case 'address-amount': return t('The address asked for a different amount, so nothing was paid.');
      case 'address-limits': return tSec('This address accepts {{min}} to {{max}} sats.', { min: I18N.fmtNum(p.min), max: I18N.fmtNum(p.max) });
      case 'withdraw-not-link':
      case 'withdraw-bad-link': return tSec('That doesn’t read as a withdraw link.');
      case 'withdraw-insecure': return tSec('{{domain}} isn’t using a secure connection, so Coaster won’t use it.', p);
      case 'withdraw-private': return tSec('That link points at a private address, so Coaster won’t open it.');
      case 'withdraw-unreachable': return tSec('Couldn’t reach {{domain}}', p);
      case 'withdraw-bad-response': return tSec('{{domain}} didn’t answer with a withdraw link.', p);
      case 'withdraw-not-withdraw': return tSec('That link is not a withdraw link.');
      case 'withdraw-bad-limits': return tSec('{{domain}} gave withdrawal limits that make no sense.', p);
      case 'withdraw-refused': return p.reason ? tSec('{{domain}} said: {{reason}}', p) : tSec('{{domain}} refused the withdrawal.', p);
      case 'withdraw-restricted': return tSec('This wallet connection doesn’t allow creating invoices.');
      case 'withdraw-make-invoice': return tSec('Your wallet couldn’t make an invoice.');
      case 'withdraw-unconfirmed': return tSec('Coaster can’t tell whether the first attempt was paid. Check your wallet’s history before trying again.');
      case 'amount-needed': return t('Enter an amount in sats.');
      case 'not-payable': return t('Enter a Lightning invoice or address.');
      case 'no-amount': return tSec('This invoice has no amount, so Coaster will not pay it.');
      case 'expired': return t('This invoice has expired.');
      case 'already-paying': return t('This payment is already being sent.');
      case 'unknown-outcome': return tSec('No answer from the wallet. The payment may have gone through, so check its history before you try again.');
    }
    const text = I18N.controlError({ error: (e && e.message) || '', errorKey: e && e.key, errorParams: p });
    return String(text || t('Something went wrong')).replace(/\bSidecar\b/g, 'Coaster');
  }

  // What to say after an unlock that did not work. '' when it did.
  function unlockProblem(r) {
    if (r.status === 'ok') return '';
    if (r.status === 'throttled') return tSec('Too many attempts. Try again in {{seconds}}s.', { seconds: Math.ceil(r.waitMs / 1000) });
    if (r.status === 'wiped') return tSec('Too many attempts. All data on this device was erased.');
    if (r.status === 'bad') {
      return r.remaining > 10 ? tSec('Incorrect PIN')
        : tn('Incorrect PIN. {{count}} attempt left before all data is erased.', 'Incorrect PIN. {{count}} attempts left before all data is erased.', r.remaining);
    }
    return errorText({ message: r.error });
  }

  // ---- people ----
  const npubOf = (a) => a.npub || self.NostrTools.nip19.npubEncode(a.pubkey);
  const short = (s, head, tail) => (s.length > head + tail + 1 ? s.slice(0, head) + '…' + s.slice(-tail) : s);
  const shortNpub = (a) => short(npubOf(a), 10, 6);
  const nameOf = (a) => a.name || self.cocktailName(a.pubkey);

  // A picture from the person's profile, or Coaster's mark when there is none or it will not load. Pictures come from whatever host
  // the profile names, so only over https and without saying where the request came from.
  // One already shown here is put straight back: only its first arrival fades in.
  const seen = new Set();
  function avatar(a, cls) {
    const box = h('span.avatar' + (cls ? '.' + cls : ''), { 'aria-hidden': 'true' });
    // The mark in eggshell: the brand's orange is for Coaster itself, not for whoever has no picture.
    const none = () => box.replaceChildren(h('img.mark', { src: 'icons/person.svg', alt: '', draggable: false }));
    if (!/^https:\/\//i.test(a.picture || '')) none();
    else {
      const known = seen.has(a.picture);
      const img = h(known ? 'img' : 'img.new', { alt: '', draggable: false, referrerPolicy: 'no-referrer', decoding: known ? 'sync' : 'async' });
      img.onload = () => { seen.add(a.picture); box.replaceChildren(img); };
      img.onerror = none;
      img.src = a.picture;
      if (known && img.complete && img.naturalWidth) box.replaceChildren(img);
    }
    return box;
  }
  // Avatar, name and npub: the line that says who, wherever one is needed.
  const who = (a, detail) => [
    avatar(a),
    h('span.who', null, h('span.who-name.name', { dir: 'auto' }, nameOf(a)), h('span.who-sub', null, detail || shortNpub(a))),
  ];

  // ---- numbers ----
  const num = (n) => I18N.fmtNum(Number(n) || 0);
  const sats = (n) => tn('{{count}} sat', '{{count}} sats', Number(n) || 0);

  // Things to do, one under another. An outlined button does something; a row with an arrow
  // (link) opens a page of settings; underlined words are a minor extra beside something else.
  const stack = (...buttons) => h('div.buttons.stack', null, ...buttons);

  // Dimmed or Blackout. Remembered beside the page as well as in Settings, because Settings take
  // a moment to arrive and a black screen should not flash gray first.
  const MODE_KEY = 'coaster_mode';
  function setMode(mode) {
    if (mode === 'blackout') document.documentElement.dataset.mode = mode;
    else delete document.documentElement.dataset.mode;
  }
  function applyMode(settings) {
    const mode = settings && settings.appearance === 'blackout' ? 'blackout' : 'dimmed';
    setMode(mode);
    try { localStorage.setItem(MODE_KEY, mode); } catch (_) {}
  }
  try { setMode(localStorage.getItem(MODE_KEY)); } catch (_) {}

  // An amount in sats: text with the number keypad, as in Sidecar. A real number field changes under
  // the scroll wheel and the arrow keys, which money never may. It keeps whole numbers only, in any
  // digits, and drops the cents of a pasted "12.50" instead of reading it as 1250.
  const DIGITS = [0x660, 0x6f0, 0x966, 0xe50]; // where Arabic, Persian, Hindi and Thai zero are
  // A PASTE OR A DROP HAS TO BE AN AMOUNT. "5,000", "12.50" and "21 sats" are; a line of text with a
  // 3 in it is not, and is refused whole rather than read as 3. Same rule as Sidecar's.
  const AMOUNT_TEXT = /^₿?\s?(?:\p{Nd}+|\p{Nd}{1,3}(?:[.,'\u2019 \u00a0\u202f\u2009\u066c]\p{Nd}{3})+|\p{Nd}{1,2}(?:,\p{Nd}{2})+,\p{Nd}{3})(?:[.,\u066b]\p{Nd}{1,2}|\s?sats?)?$/iu;
  function amountInput(props) {
    const el = h('input', { type: 'text', inputMode: 'numeric', autocomplete: 'off', ...props });
    el.addEventListener('input', () => {
      const plain = el.value.replace(/\p{Nd}/gu, (d) => { const from = DIGITS.find((z) => d.charCodeAt(0) >= z && d.charCodeAt(0) < z + 10); return from ? String(d.charCodeAt(0) - from) : d; })
        .trim().replace(/[.,]\d{1,2}$/, '').replace(/[^0-9]/g, '');
      if (plain !== el.value) el.value = plain;
    });
    el.addEventListener('beforeinput', (e) => {
      if (!/^insertFrom(?:Paste|Drop)/.test(e.inputType)) return;
      const text = e.data != null ? e.data : e.dataTransfer ? e.dataTransfer.getData('text/plain') : null;
      if (text != null && !AMOUNT_TEXT.test(text.trim())) e.preventDefault();
    });
    return el;
  }

  // Why Coaster is locked, when it locked itself without being asked: an update, or the browser
  // closing with auto-lock on Never. After any other lock there is nothing to explain. The worker
  // keeps both (lock.js); a browser close leaves no reason, because it empties session storage.
  function whyLocked() {
    const line = h('p.why-locked', { hidden: true });
    Promise.all([chrome.storage.local.get('unlockAfterUpdate'), chrome.storage.session.get('sidecar_lock_reason'), send('COASTER_GET_SETTINGS')])
      .then(([{ unlockAfterUpdate: version }, { sidecar_lock_reason: reason }, settings]) => {
        line.textContent = version ? t('Coaster updated to {{version}}.', { version })
          : settings.autoLockMinutes === 0 && !reason ? t('Locked since your browser closed.') : '';
        line.hidden = !line.textContent;
      }).catch(() => {});
    return line;
  }

  self.CoasterUI = { h, whyLocked, icon, iconButton, send, errorText, unlockProblem, npubOf, short, shortNpub, nameOf, avatar, who, num, sats, stack, applyMode, amountInput };
})();

// ---- pieces only the panel uses: sheets, forms, copying, secrets ----
(function () {
  'use strict';
  const { t, tSec } = self.SidecarI18n;
  const UI = self.CoasterUI;
  const { h, icon, iconButton, errorText, num, stack } = UI;

  const say = (text) => { const live = document.getElementById('live'); if (live) live.textContent = text; };

  // ---- toasts ----
  // For what just happened, and for a failure with nowhere of its own to say so. As in Sidecar,
  // a tap that can be confirmed where it was made (copying, a field that is wrong) is confirmed
  // there instead. The host is a live region, so a toast is read out without say().
  const TOAST_MS = 3200;
  const TOAST_ERROR_MS = 6000;
  // Nothing may cover an approval, neither the site's name nor the buttons, so a toast waits
  // until it is answered. See cover().
  const held = [];
  const asking = () => { const a = document.getElementById('approval'); return !!a && !a.hidden; };
  function toast(message, kind) {
    const host = document.getElementById('toasts');
    if (!host || !message) return;
    if (asking()) { held.push([message, kind]); return; }
    const bad = kind === 'error';
    // The same words again replace the ones on screen, rather than stacking up.
    for (const old of host.children) if (old.textContent === message) old.remove();
    const el = h('div.toast' + (bad ? '.bad' : ''), null, icon(bad ? 'warn' : 'check'), h('span', { dir: 'auto' }, message));
    const end = () => { clearTimeout(timer); el.classList.remove('shown'); setTimeout(() => el.remove(), 250); };
    const timer = setTimeout(end, bad ? TOAST_ERROR_MS : TOAST_MS);
    el.addEventListener('click', end);
    host.append(el);
    requestAnimationFrame(() => el.classList.add('shown'));
  }
  const fault = (e) => toast(errorText(e), 'error');
  // Erasing starts the panel over, so its toast waits for the new one.
  const AFTER = 'coaster_toast';
  function toastAfterReload(message) { try { sessionStorage.setItem(AFTER, message); } catch (_) {} }
  function toastFromBefore() {
    try { const m = sessionStorage.getItem(AFTER); sessionStorage.removeItem(AFTER); toast(m); } catch (_) {}
  }

  // ---- sheets: a page over the panel, with a way back ----
  // Or, with `card`, a small card over whatever is there, dimmed and out of focus behind it. As in
  // Sidecar, anything done to an account or a wallet is a card; Settings, relays and a site are pages.
  // `card` is the word on the button that closes it, left out when what is on the card has a Cancel
  // or Done of its own. `top` is a page opened from the header, with an X at its end as in Sidecar; a
  // page opened from another one goes back.
  const open = [];
  function sheet(title, build, { onClose, mark, card, top } = {}) {
    const back = document.activeElement;
    const body = h(card ? 'div.box-body' : 'div.sheet-body');
    // A site's address stays on one line, with all of it in the tooltip. Other titles are ours, and wrap.
    const head = h('h1', mark ? { tabIndex: -1, className: 'one-line', title, dir: 'ltr' } : { tabIndex: -1, dir: 'auto' }, title);
    const el = card ? h('section.sheet.card-sheet', { role: 'dialog', 'aria-label': title },
      h('div.box', null, head, body, h('button.card-close', { onclick: () => close() }, card)))
      : h('section.sheet', { role: 'dialog', 'aria-label': title }, top ? h('header.sheet-head.top-level', null, head, iconButton('close', t('Close'), () => close()))
        : h('header.sheet-head', null, iconButton('back', t('Back'), () => close()), mark, head), body);
    const entry = { el, close, card };
    if (card) {
      // A click beside the card closes it and any card it came from, but not once something is typed or
      // under way. It has to start there too: selecting text can end outside.
      let from = null;
      el.addEventListener('pointerdown', (e) => { from = e.target; });
      el.addEventListener('click', (e) => {
        if (e.target !== el || from !== el || el.querySelector('[aria-busy]') || [...el.querySelectorAll('input')].some((i) => i.value)) return;
        close();
        while (open.length && open[open.length - 1].card) open[open.length - 1].close();
      });
    }
    function close() {
      const i = open.indexOf(entry);
      if (i === -1) return;
      // Anything opened from here goes with it.
      while (open.length > i + 1) open[open.length - 1].close();
      open.pop();
      // A key or PIN must not stay behind in a detached field.
      for (const f of el.querySelectorAll('input, textarea')) f.value = '';
      el.remove();
      cover();
      if (onClose) onClose();
      if (back && back.isConnected) back.focus();
    }
    // The next step of the same page starts at its top, however far down the last one was read.
    const turn = (...nodes) => { body.replaceChildren(...nodes.filter(Boolean)); (card ? el : body).scrollTop = 0; };
    const redraw = () => body.replaceChildren(...[build({ close, redraw, body, turn })].flat().filter(Boolean));
    entry.redraw = redraw;
    redraw();
    open.push(entry);
    document.getElementById('sheets').append(el);
    cover();
    const first = body.querySelector('[data-first]');
    (first || head).focus();
    return entry;
  }
  // What this is, in two sentences: on About, and where accounts are added.
  const pitch = () => t('A simple multi-account Nostr signer with a Lightning wallet for each account. Your keys stay encrypted on this device.');
  // The horizontal logo.
  const logo = () => [h('img.mark', { src: 'icons/icon.svg', alt: '' }), h('span.coaster-name')];
  const lockup = () => h('div.lockup', { role: 'img', 'aria-label': 'Coaster' }, ...logo());
  // "by Sidecar", with its logo standing on the line.
  const sidecarLogo = () => h('span.sidecar-logo', { role: 'img', 'aria-label': 'Sidecar' });
  function bySidecar() {
    const [before, after] = t('by {{sidecar}}').split('{{sidecar}}');
    return h('div.byline', null, before, sidecarLogo(), after);
  }
  // Only the topmost layer can be reached by keyboard or a screen reader.
  function cover() {
    const app = document.getElementById('app');
    const covered = asking();
    app.inert = covered || open.length > 0;
    document.getElementById('timer').inert = covered;
    open.forEach((s, i) => { s.el.inert = covered || i < open.length - 1; });
    if (!covered) for (const [message, kind] of held.splice(0)) toast(message, kind);
  }
  const closeSheets = () => { while (open.length) open[open.length - 1].close(); };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open.length && !asking()) open[open.length - 1].close();
  });

  // ---- forms ----
  // A form that says what went wrong under its fields and cannot be sent twice.
  // `joined` is a single field that carries the button on its end, as an icon named by `submit`.
  function form({ fields, submit, action, danger, cancel, joined }) {
    const error = h('p.error', { role: 'alert' });
    const go = joined ? h('button.primary', { title: submit, 'aria-label': submit }, icon(joined.icon))
      : h(danger ? 'button.danger-btn' : 'button.primary', null, submit);
    go.type = 'submit';
    const f = h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        if (go.disabled) return;
        error.textContent = '';
        go.disabled = true;
        go.setAttribute('aria-busy', 'true');
        try {
          const problem = await action();
          if (problem) error.textContent = problem;
        } catch (err) { error.textContent = errorText(err); }
        go.disabled = false;
        go.removeAttribute('aria-busy');
      },
    }, ...(joined ? [h('div.joined', null, joined.input, go), error]
      : [...fields, error, cancel ? stack(go, h('button.quiet', { onclick: cancel, 'data-cancel': '' }, t('Cancel'))) : h('div.buttons', null, go)]));
    return f;
  }
  // A button that works on something by itself: busy until it is done, and a toast if it fails.
  function act(label, action, cls) {
    const b = h('button' + (cls ? '.' + cls : ''), {
      onclick: async () => {
        if (b.disabled) return;
        b.disabled = true;
        b.setAttribute('aria-busy', 'true');
        try { await action(); } catch (e) { fault(e); }
        b.disabled = false;
        b.removeAttribute('aria-busy');
      },
    }, label);
    return b;
  }
  function field(label, input, hint) {
    return h('label.field', null, h('span.label', null, label), input, hint ? h('span.hint', null, hint) : null);
  }
  const text = (props) => h('input', { type: 'text', autocomplete: 'off', spellcheck: false, ...props });
  const secret = (props) => h('input', { type: 'password', autocomplete: 'off', 'data-secret': '', ...props });
  function toggle(label, on, onchange, hint) {
    const box = h('input.switch', { type: 'checkbox', checked: on, role: 'switch' });
    box.addEventListener('change', async () => {
      box.disabled = true;
      try { await onchange(box.checked); } catch (e) { box.checked = !box.checked; fault(e); }
      box.disabled = false;
    });
    return h('label.toggle', null, h('span', null, h('span.toggle-label', null, label), hint ? h('span.hint', null, hint) : null), box);
  }

  // ---- copying ----
  // A copied secret stays on the clipboard until something replaces it. As in Sidecar, clearing it
  // is the person's own press, on a card that stays until they answer it: a page may only write the
  // clipboard while it has the focus, so a timer fails for anyone who has gone to paste it
  // somewhere, and one that works can wipe something copied since. Another copy made here has
  // already replaced the secret, so it takes the card away.
  let clipCard = null;
  function closeClipCard() {
    const card = clipCard;
    clipCard = null;
    if (!card) return;
    card.classList.remove('shown');
    setTimeout(() => card.remove(), 250);
  }
  function showClipCard(what) {
    closeClipCard();
    const clear = h('button', {
      onclick: async () => {
        // On a failure the card stays: the secret does too.
        try { await navigator.clipboard.writeText(''); } catch (_) { toast(t('Couldn’t clear the clipboard. Try again.'), 'error'); return; }
        closeClipCard();
        toast(t('Clipboard cleared'));
      },
    }, t('Clear clipboard'));
    const card = h('div.toast.clip-card', { role: 'status' }, h('p', null, t('{{what}} copied. Clear your clipboard after pasting.', { what })),
      h('div.buttons', null, h('button', { onclick: closeClipCard }, t('Dismiss')), clear));
    document.getElementById('toasts').append(card);
    requestAnimationFrame(() => card.classList.add('shown'));
    clipCard = card;
  }
  // Selecting the secret on screen and copying that is still the secret.
  document.addEventListener('copy', (e) => {
    const at = getSelection().anchorNode;
    const from = at && (at.nodeType === 1 ? at : at.parentElement);
    if (from && from.closest('.secret-text') && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName || '')) return;
    closeClipCard();
  }, true);
  async function copy(value, secretName) {
    await navigator.clipboard.writeText(value);
    if (secretName) showClipCard(secretName); else closeClipCard();
  }
  // Confirms on the button itself.
  function copyIcon(value, label) {
    const b = iconButton('copy', label, async () => {
      try { await copy(value); } catch (_) { toast(t('Couldn’t copy'), 'error'); return; }
      b.replaceChildren(icon('check'));
      say(t('Copied'));
      setTimeout(() => b.replaceChildren(icon('copy')), 1500);
    });
    return b;
  }
  // `secretName` is what the clipboard card calls it, for a secret.
  function copyButton(value, label, secretName, onCopied) {
    const b = h('button', {
      onclick: async () => {
        try { await copy(value, secretName); } catch (_) { b.textContent = t('Couldn’t copy'); return; }
        if (onCopied) onCopied();
        b.textContent = t('Copied');
        say(b.textContent);
        setTimeout(() => { b.textContent = label; }, 2500);
      },
    }, label);
    return b;
  }

  // A private key pasted where it does not belong is stopped before it is typed anywhere.
  document.addEventListener('paste', (e) => {
    const at = e.target;
    if (!at || !at.matches || !at.matches('input, textarea') || at.hasAttribute('data-secret')) return;
    if (!/\b(nsec1|ncryptsec1)[0-9a-z]{20}/i.test((e.clipboardData && e.clipboardData.getData('text')) || '')) return;
    e.preventDefault();
    const old = at.parentElement.querySelector('.paste-note');
    if (old) old.remove();
    at.after(h('p.error.paste-note', { role: 'alert' }, tSec('That is a private key, so it was not pasted here.')));
  }, true);

  // A code to scan (qr.js). `middle` is what its center holds, if anything: 'logo', or an avatar.
  const MARK = { size: 480, width: 0.25, d: 'M0 240a240 240 0 1 0 480 0a240 240 0 1 0 -480 0ZM135.368 433.526A220 220 0 1 1 433.526 135.368A80 80 0 0 1 368.902 253.209A125 125 0 0 0 253.209 368.902A80 80 0 0 1 135.368 433.526Z' }; // icons/icon.svg
  const qr = (value, label, middle) => self.SidecarQR.view(value, { label, mark: middle === 'logo' ? MARK : null, over: middle instanceof Element ? middle : null });
  // A secret on screen, as in Sidecar: to read, copy or scan, and not for long. After 30 seconds
  // `expired` puts the PIN form back. The QR code takes the place of the text and has 30 seconds of its
  // own, so it does not vanish while someone is still aiming at it.
  const REVEAL_MS = 30000;
  function reveal(value, { label, secretName, copyLabel, hint, onCopied, extra, expired }) {
    const words = h('div.secret-text.mono', { oncopy: onCopied || null }, value);
    const about = h('p.note', { hidden: true }, hint);
    const left = h('p.note.countdown', { role: 'timer' });
    let code = null;
    let end = Date.now() + REVEAL_MS;
    let rest = 0; // what the text had left when the code took its place
    const paint = () => {
      const seconds = num(Math.max(1, Math.ceil((end - Date.now()) / 1000)));
      left.textContent = code ? tSec('QR code hiding in {{seconds}}s.', { seconds }) : tSec('Hiding in {{seconds}}s. Reveal again with your PIN.', { seconds });
    };
    const flip = () => {
      if (code) { code.replaceWith(words); code = null; end = Date.now() + rest; } else {
        rest = end - Date.now();
        words.replaceWith(code = qr(value, label));
        end = Date.now() + REVEAL_MS;
      }
      about.hidden = !code;
      turn.textContent = code ? tSec('Hide QR code') : tSec('Show QR code');
      paint();
    };
    const turn = h('button', { onclick: flip }, tSec('Show QR code'));
    const box = h('div.reveal', null, words, about, left, UI.stack(...[copyButton(value, copyLabel, secretName, onCopied), turn, extra].filter(Boolean)));
    const clock = setInterval(() => {
      if (!box.isConnected) { clearInterval(clock); return; }
      if (Date.now() < end) { paint(); return; }
      if (code) { flip(); return; }
      clearInterval(clock);
      expired();
    }, 1000);
    paint();
    return box;
  }
  // A dropdown with our own arrow: the browser draws its arrow against the edge.
  const dropdown = (select) => h('span.dropdown', null, select, icon('chevron'));
  // A row that opens something.
  const link = (label, onclick, detail) => h('button.row-link', { onclick }, h('span.row-link-label', null, label),
    detail ? h('span.row-link-detail', { dir: 'auto' }, detail) : null, icon('next'));

  // The lists of apps and wallets live on the site, so they stay current without an update here. They open in this language and look.
  const listUrl = (page) => 'https://sidecar.top/coaster/' + page + '?lang=' + encodeURIComponent(self.SidecarI18n.lang);
  const openList = (page) => chrome.tabs.create({ url: listUrl(page) });
  // The one quiet thing at the foot of a list: a disc with a sign in it, and a few words.
  const footLabel = (sign, words) => [h('span.disc', null, icon(sign)), words];

  // One of a few, as radio buttons. Each group is its own, even for two accounts of the same name.
  let groups = 0;
  function choice(name, options, value, onchange) {
    const group = 'choice-' + ++groups;
    return h('div.choice', { role: 'radiogroup', 'aria-label': name }, options.map(([v, label]) => {
      const r = h('input', { type: 'radio', name: group, checked: v === value });
      r.addEventListener('change', () => { if (r.checked) onchange(v); });
      return h('label', null, r, h('span', null, label));
    }));
  }

  // Switching accounts takes two taps, as in Sidecar: the first one asks, on the row itself, and puts
  // a way out at its end. `end` is what that takes the place of, if anything. Asking on one row
  // stops asking on any other.
  let asked = null;
  function twoTaps(row, press, end, question, go) {
    const [name, sub] = [press.querySelector('.who-name'), press.querySelector('.who-sub')];
    const was = [name.textContent, sub.textContent];
    const no = iconButton('close', t('Cancel'), () => { stop(); press.focus(); });
    const stop = () => {
      row.classList.remove('asking');
      [name.textContent, sub.textContent] = was;
      if (end) no.replaceWith(end); else no.remove();
      asked = null;
    };
    press.addEventListener('click', () => {
      if (asked && asked.row === row) { asked = null; go(); return; }
      if (asked) asked.stop();
      asked = { row, stop };
      row.classList.add('asking');
      name.textContent = question;
      sub.textContent = t('Tap again to confirm');
      if (end) end.replaceWith(no); else row.append(no);
      say(question + ' ' + sub.textContent);
    });
  }

  // The site in the front tab of this window, or ''.
  const frontTab = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0] || {};
  const hostOf = (tab) => self.SidecarPrivateHost.siteKey(tab.url);
  // A site's own icon, from a tab it is open in, or a globe when there is none or it does not load.
  // Never on an approval: a site picks its icon, so there it could dress as another.
  async function siteIcon(host) {
    const box = h('span.here-icon', null, icon('globe'));
    const tabs = [await frontTab(), ...await chrome.tabs.query({})];
    const url = (tabs.find((tab) => tab.favIconUrl && hostOf(tab) === host) || {}).favIconUrl || '';
    if (!/^(https?:|data:image\/)/i.test(url)) return box;
    const img = h('img', { alt: '', referrerPolicy: 'no-referrer', decoding: 'sync' });
    img.onload = () => box.replaceChildren(img);
    img.src = url;
    return box;
  }
  const currentHost = async () => hostOf(await frontTab());

  Object.assign(UI, { logo, lockup, sidecarLogo, bySidecar, pitch, say, toast, fault, toastAfterReload, toastFromBefore, sheet, cover, closeSheets, form, act, field, text, secret, toggle, copy, copyIcon, copyButton, qr, reveal, dropdown, link, openList, listUrl, footLabel, twoTaps, choice, frontTab, currentHost, siteIcon });
})();
