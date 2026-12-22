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
    lock: 'M5 11h14a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1M8 11V7a4 4 0 0 1 8 0v4',
    sliders: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4M8 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    chevron: 'M6 9l6 6 6-6',
    next: 'M9 6l6 6-6 6',
    back: 'M15 6l-6 6 6 6',
    check: 'M20 6L9 17l-5-5',
    close: 'M18 6L6 18M6 6l12 12',
    copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
    eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
    eyeOff: 'M4 4l16 16M10 5.2A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3 3.8M6.5 6.6A16 16 0 0 0 2 12s4 7 10 7a10 10 0 0 0 5-1.4',
    warn: 'M12 9v4M12 17h.01M10.3 3.9L2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0',
    up: 'M12 19V5M6 11l6-6 6 6',
    down: 'M12 5v14M6 13l6 6 6-6',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
    refresh: 'M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6',
    drag: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  };
  function icon(name) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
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
      const timer = setTimeout(() => reject(new Error(t('Coaster did not answer. Try again.'))), SEND_TIMEOUT_MS);
      chrome.runtime.sendMessage({ ...fields, type }, (r) => {
        clearTimeout(timer);
        const err = chrome.runtime.lastError;
        if (err || !r) { reject(new Error(t('Coaster did not answer. Try again.'))); return; }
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
      case 'no-answer': return tSec('The wallet did not answer. Check that it is online.');
      case 'backup-unreadable': return tSec('The backup could not be read.');
      case 'address-bad':
      case 'address-missing': return t('That Lightning address was not found.');
      case 'address-unreachable': return t('That Lightning address did not answer. Try again later.');
      case 'address-amount': return t('The address asked for a different amount, so nothing was paid.');
      case 'address-limits': return tSec('This address accepts {{min}} to {{max}} sats.', { min: I18N.fmtNum(p.min), max: I18N.fmtNum(p.max) });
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
    const none = () => box.replaceChildren(h('img.mark', { src: 'icons/icon.svg', alt: '' }));
    if (!/^https:\/\//i.test(a.picture || '')) none();
    else {
      const known = seen.has(a.picture);
      const img = h(known ? 'img' : 'img.new', { alt: '', referrerPolicy: 'no-referrer', decoding: known ? 'sync' : 'async' });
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

  self.CoasterUI = { h, icon, iconButton, send, errorText, unlockProblem, npubOf, short, shortNpub, nameOf, avatar, who, num, sats, applyMode };
})();

// ---- pieces only the panel uses: sheets, forms, copying, secrets ----
(function () {
  'use strict';
  const { t, tSec } = self.SidecarI18n;
  const UI = self.CoasterUI;
  const { h, icon, iconButton, errorText } = UI;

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
  const open = [];
  function sheet(title, build, { onClose } = {}) {
    const back = document.activeElement;
    const body = h('div.sheet-body');
    const head = h('h1', { tabIndex: -1 }, title);
    const el = h('section.sheet', { role: 'dialog', 'aria-label': title }, h('header.sheet-head', null, iconButton('back', t('Back'), () => close()), head), body);
    const entry = { el, close };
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
    const redraw = () => body.replaceChildren(...[build({ close, redraw, body })].flat().filter(Boolean));
    entry.redraw = redraw;
    redraw();
    open.push(entry);
    document.getElementById('sheets').append(el);
    cover();
    const first = body.querySelector('[data-first]');
    (first || head).focus();
    return entry;
  }
  // Only the topmost layer can be reached by keyboard or a screen reader.
  function cover() {
    const app = document.getElementById('app');
    const covered = asking();
    app.inert = covered || open.length > 0;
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
      : [...fields, error, h('div.buttons', null, cancel ? h('button', { onclick: cancel }, t('Cancel')) : null, go)]));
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
  // A secret is cleared from the clipboard after a minute. The clear is blind, because reading
  // the clipboard needs a permission Coaster does not ask for, so any later copy cancels it.
  const CLEAR_MS = 60000;
  let clearTimer = null;
  document.addEventListener('copy', () => clearTimeout(clearTimer), true);
  async function copy(value, isSecret) {
    await navigator.clipboard.writeText(value);
    clearTimeout(clearTimer);
    if (isSecret) clearTimer = setTimeout(() => navigator.clipboard.writeText('').catch(() => {}), CLEAR_MS);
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
  function copyButton(value, label, isSecret) {
    const b = h('button', {
      onclick: async () => {
        try { await copy(value, isSecret); } catch (_) { b.textContent = t('Couldn’t copy'); return; }
        b.textContent = isSecret ? tSec('Copied. Clears in a minute.') : t('Copied');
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

  // `middle` clears a disc in the center: 'logo' draws the mark there, 'face' leaves it for an
  // avatar laid over it (.qr-face). It hides some of the code, so the code is then drawn with
  // the most spare data there is (H), which leaves it readable.
  const MARK = 'M0 240a240 240 0 1 0 480 0a240 240 0 1 0 -480 0ZM135.368 433.526A220 220 0 1 1 433.526 135.368A80 80 0 0 1 368.902 253.209A125 125 0 0 0 253.209 368.902A80 80 0 0 1 135.368 433.526Z'; // icons/icon.svg
  const qr = (value, label, middle) => {
    const c = h('canvas.qr', { role: 'img', 'aria-label': label });
    self.SidecarQR.draw(c, value, 440, middle ? 'H' : value.length > 300 ? 'L' : 'M');
    if (middle) {
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(220, 220, 56, 0, 2 * Math.PI);
      g.fill();
    }
    if (middle === 'logo') {
      const g = c.getContext('2d');
      g.translate(172, 172);
      g.scale(0.2, 0.2);
      g.fillStyle = '#EA772F';
      g.fill(new Path2D(MARK), 'evenodd');
    }
    return c;
  };
  // A dropdown with our own arrow: the browser draws its arrow against the edge.
  const dropdown = (select) => h('span.dropdown', null, select, icon('chevron'));
  // A row that opens something.
  const link = (label, onclick, detail) => h('button.row-link', { onclick }, h('span.row-link-label', null, label),
    detail ? h('span.row-link-detail', { dir: 'auto' }, detail) : null, icon('next'));

  // One of a few, as radio buttons.
  function choice(name, options, value, onchange) {
    return h('div.choice', { role: 'radiogroup', 'aria-label': name }, options.map(([v, label]) => {
      const r = h('input', { type: 'radio', name: name, checked: v === value });
      r.addEventListener('change', () => { if (r.checked) onchange(v); });
      return h('label', null, r, h('span', null, label));
    }));
  }

  // The site in the front tab of this window, or ''.
  async function currentHost() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    try { const u = new URL(tab.url); return u.protocol === 'https:' || u.protocol === 'http:' ? u.host : ''; } catch (_) { return ''; }
  }

  Object.assign(UI, { say, toast, fault, toastAfterReload, toastFromBefore, sheet, cover, closeSheets, form, act, field, text, secret, toggle, copyIcon, copyButton, qr, dropdown, link, choice, currentHost });
})();
