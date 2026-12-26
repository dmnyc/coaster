// Accounts: the list, one account's page, adding, backing up and restoring.
(function () {
  'use strict';
  const I18N = self.SidecarI18n;
  const { t, tn, tSec } = I18N;
  const UI = self.CoasterUI;
  const { h, icon, iconButton, send, nameOf, who, npubOf, sheet, form, field, secret, copyIcon, link } = UI;
  const NT = self.NostrTools;
  const MIN_KEY_PASSWORD = 8;
  const SLOW_MS = 4000;

  // ---- encrypted keys (ncryptsec, NIP-49) ----
  // The work is deliberately slow, so it runs in its own thread.
  let seq = 0;
  function nip49(op, args) {
    return new Promise((resolve, reject) => {
      const w = new Worker('nip49-worker.js');
      const done = (fn, v) => { w.terminate(); fn(v); };
      w.onmessage = (e) => (e.data.ok ? done(resolve, e.data.result) : done(reject, new Error(e.data.error)));
      w.onerror = () => done(reject, new Error('worker failed'));
      w.postMessage({ id: ++seq, op, args });
    });
  }
  // How much memory the key asks for, read without decrypting it: 2^24 would take 16 GB.
  function keyCost(ncryptsec) {
    const chars = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
    const s = ncryptsec.toLowerCase();
    let acc = 0;
    let bits = 0;
    for (const ch of s.slice(s.lastIndexOf('1') + 1)) {
      const v = chars.indexOf(ch);
      if (v < 0) return null;
      acc = (acc << 5) | v;
      bits += 5;
      if (bits >= 16) return (acc >> (bits - 16)) & 0xff;
    }
    return null;
  }
  async function openEncryptedKey(ncryptsec, password) {
    try {
      const cost = keyCost(ncryptsec);
      if (cost == null || cost > 20) throw new Error('too costly');
      return NT.nip19.nsecEncode(await nip49('decrypt', [ncryptsec, password]));
    } catch (_) { throw new Error(tSec('Incorrect password, or not a valid ncryptsec key.')); }
  }

  // An nsec or 64 hex characters, as a public key. null when it is neither.
  function pubkeyOfSecret(value) {
    try {
      const v = value.trim();
      const bytes = /^[0-9a-f]{64}$/i.test(v) ? Uint8Array.from(v.match(/../g), (x) => parseInt(x, 16)) : NT.nip19.decode(v).data;
      return bytes instanceof Uint8Array ? NT.getPublicKey(bytes) : null;
    } catch (_) { return null; }
  }

  // ---- the tab ----
  // As in Sidecar, a long list folds, but later, since there is less on this screen: five accounts,
  // the active one always among them, then a button for the rest. It starts at seven, so the button
  // never stands in for a single row. Opening it is not remembered. It folds again after a quiet
  // spell and on leaving the tab, and an account that is new opens it, so you see where it landed.
  const FOLD_AT = 7;
  const FOLD_TO = 5;
  const FOLD_IDLE_MS = 30000;
  let unfolded = false;
  let foldTimer = null;
  let seen = null;             // accounts at the last draw, to notice a new one
  let paintList = () => {};    // draws the list on screen again
  function fold() { clearTimeout(foldTimer); unfolded = false; }
  function unfold() {
    unfolded = true;
    clearTimeout(foldTimer);
    foldTimer = setTimeout(() => {
      // Never out from under a drag, or behind something opened from one of the rows.
      if (document.querySelector('.item.dragging') || document.getElementById('app').inert) { unfold(); return; }
      fold();
      paintList();
    }, FOLD_IDLE_MS);
  }
  function tab(app) {
    const { accounts, activePubkey } = app.state;
    if (seen && accounts.some((a) => !seen.has(a.pubkey))) unfold();
    seen = new Set(accounts.map((a) => a.pubkey));
    if (!accounts.length) return [h('h2', null, t('Add your first account')), ...addChoices(app)];
    const list = h('ul.list.cards');
    const rows = accounts.map((a) => {
      const on = a.pubkey === activePubkey;
      const press = h('button.item-main', { 'aria-pressed': String(on) }, ...who(a), on ? icon('check') : null);
      const options = iconButton('more', t('Options for {{name}}', { name: nameOf(a) }), () => accountSheet(app, a.pubkey));
      const li = h('li.item' + (on ? '.on' : ''), null, press, h('div.item-actions', null, options), on ? self.PanelWallet.line(app) : null);
      if (!on) UI.twoTaps(li, press, options, t('Set as active?'), () => app.activate(a.pubkey));
      li.dataset.pubkey = a.pubkey;
      return li;
    });
    const words = h('span');
    const more = h('button.more', { onclick: () => { if (unfolded) fold(); else unfold(); paintList(); } }, words, icon('chevron'));
    paintList = () => {
      const all = app.state.accounts; // dragging changes the order
      const folded = all.length >= FOLD_AT && !unfolded;
      const others = all.filter((a) => a.pubkey !== activePubkey).slice(0, FOLD_TO - 1);
      const shown = folded ? all.filter((a) => a.pubkey === activePubkey || others.includes(a)) : all;
      list.classList.toggle('folded', folded);
      list.replaceChildren(...shown.map((a) => rows.find((li) => li.dataset.pubkey === a.pubkey)).filter(Boolean));
      more.hidden = all.length < FOLD_AT;
      more.setAttribute('aria-expanded', String(!folded));
      words.textContent = folded ? tn('{{count}} more account', '{{count}} more accounts', all.length - shown.length) : t('Show less');
    };
    paintList();
    // Anything done with an open list starts the quiet spell over.
    for (const type of ['pointermove', 'pointerdown', 'keydown', 'focusin']) list.addEventListener(type, () => { if (unfolded) unfold(); }, { passive: true });
    if (rows.length > 1) sortable(app, list);
    const here = h('div');
    app.siteHere(here);
    return [here, list, more, h('button.foot-btn', { onclick: () => addSheet(app) }, ...addLabel()), reminder(app)].filter(Boolean);
  }
  // An account made here whose key was never saved: one at a time, the active one first.
  function reminder(app) {
    const left = app.state.accounts.filter((a) => app.unsaved.includes(a.pubkey));
    const a = left.find((x) => x.pubkey === app.state.activePubkey) || left[0];
    if (!a) return null;
    return h('button.here.remind', { onclick: () => backupSheet(app, a) }, icon('warn'), h('span.who', null,
      h('span.who-name.name', { dir: 'auto' }, tSec('Back up {{name}}', { name: nameOf(a) })),
      h('span.who-sub', null, tSec('Its key is only in this browser.'))), icon('next'));
  }
  // Dragging a row, as in Sidecar: it lifts and follows the pointer, a line shows where it will land,
  // and the others stay where they are until it is let go. Alt and an arrow key do the same. A
  // folded list opens first, so every place in it can be reached.
  function sortable(app, list) {
    const START = 6; // less than this is a click
    const EDGE = 48; // this near the top or bottom, the page scrolls along
    const rows = () => [...list.children];
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let held = null; // { li, y, now, scroll, view, moving }
    // Everything slides from where it was seen to where it belongs.
    const place = (change) => {
      const before = new Map(rows().map((li) => [li, li.getBoundingClientRect().top]));
      change();
      for (const li of still ? [] : rows()) {
        const by = before.get(li) - li.getBoundingClientRect().top;
        if (by) li.animate({ transform: [`translateY(${by}px)`, 'none'] }, { duration: 180, easing: 'ease-out' });
      }
      const order = rows().map((li) => li.dataset.pubkey);
      const was = app.state.accounts;
      if (order.join() === was.map((a) => a.pubkey).join()) return;
      app.state.accounts = order.map((pk) => was.find((a) => a.pubkey === pk));
      send('COASTER_REORDER_ACCOUNTS', { pubkeys: order }).catch((e) => { UI.fault(e); app.reload(); });
    };
    const open = () => { if (list.matches('.folded')) { unfold(); paintList(); } };
    const clear = () => { for (const li of rows()) li.classList.remove('land-before', 'land-after'); };
    // The row that would come after the one held, or null at the end.
    const aim = (li, now) => {
      const others = rows().filter((o) => o !== li);
      return { others, next: others.find((o) => { const r = o.getBoundingClientRect(); return now < r.top + r.height / 2; }) || null };
    };
    const follow = () => {
      if (!held || !held.moving) return;
      if (!list.isConnected) { held = null; return; }
      const { li, view, now } = held;
      const box = view.getBoundingClientRect();
      if (now < box.top + EDGE) view.scrollTop -= 7;
      else if (now > box.bottom - EDGE) view.scrollTop += 7;
      li.style.transform = `translateY(${now - held.y + view.scrollTop - held.scroll}px)`;
      const { others, next } = aim(li, now);
      clear();
      if (next !== li.nextElementSibling) { // else it lands where it was
        if (next) next.classList.add('land-before'); else others[others.length - 1].classList.add('land-after');
      }
      requestAnimationFrame(follow);
    };
    const drop = (keep) => {
      if (!held) return;
      const { li, moving, now } = held;
      held = null;
      if (!moving) return;
      const { next } = aim(li, now); // now, not at the last frame: a quick drag may have had none
      clear();
      place(() => {
        li.classList.remove('dragging');
        list.classList.remove('sorting');
        li.style.transform = '';
        if (keep) list.insertBefore(li, next);
      });
      // Letting go is not a click on the row.
      const swallow = (e) => { e.stopPropagation(); e.preventDefault(); };
      list.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => list.removeEventListener('click', swallow, true));
    };
    list.addEventListener('pointerdown', (e) => {
      const li = e.target.closest('.item');
      if (!li || e.button || e.pointerType === 'touch' || !e.target.closest('.item-main')) return; // a finger scrolls
      const view = document.getElementById('view');
      held = { li, y: e.clientY, now: e.clientY, scroll: view.scrollTop, view, moving: false };
    });
    list.addEventListener('pointermove', (e) => {
      if (!held) return;
      held.now = e.clientY;
      if (held.moving || Math.abs(e.clientY - held.y) < START) return;
      held.moving = true;
      // The active row is shown early while folded, so opening the list can move the one held.
      const top = held.li.getBoundingClientRect().top;
      open();
      held.y += held.li.getBoundingClientRect().top - top;
      list.setPointerCapture(e.pointerId);
      held.li.classList.add('dragging');
      list.classList.add('sorting');
      follow();
    });
    list.addEventListener('pointerup', () => drop(true));
    list.addEventListener('pointercancel', () => drop(false));
    list.addEventListener('pointerleave', () => { if (held && !held.moving) held = null; });
    list.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && held && held.moving) { e.stopPropagation(); drop(false); return; }
      const li = e.target.closest('.item');
      if (!li || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      open();
      const by = e.key === 'ArrowUp' ? li.previousElementSibling : li.nextElementSibling;
      if (!by) { e.target.focus(); return; }
      place(() => { if (e.key === 'ArrowUp') by.before(li); else by.after(li); });
      e.target.focus();
    });
  }

  // ---- one account ----
  function accountSheet(app, pubkey) {
    sheet(nameOf(app.state.accounts.find((x) => x.pubkey === pubkey)), ({ close }) => {
      const a = app.state.accounts.find((x) => x.pubkey === pubkey);
      if (!a) return h('p', null, t('This account was removed.'));
      const npub = npubOf(a);
      return [
        h('div.qr-face', null, UI.qr(npub, t('QR code of this npub'), 'face'), UI.avatar(a)),
        h('div.npub-row', null, h('span.mono', null, UI.short(npub, 14, 10)), copyIcon(npub, t('Copy npub'))),
        h('div.rows', null,
          link(tSec('Back up private key'), () => backupSheet(app, a)),
          link(t('Remove account'), () => removeSheet(app, a, close))),
      ];
    }, { card: t('Close') });
  }

  function removeSheet(app, a, closeAccount) {
    sheet(t('Remove account'), ({ close }) => {
      const pin = secret({ 'data-first': '' });
      return [
        h('div.person-line', null, ...who(a)),
        h('p', null, tSec('This deletes its key and wallet connection from Coaster. Without a backup the account is lost for good.')),
        form({
          fields: [field(tSec('PIN or passphrase'), pin)],
          submit: t('Remove'), danger: true, cancel: close,
          action: async () => {
            await send('COASTER_REMOVE_ACCOUNT', { pubkey: a.pubkey, pin: pin.value });
            await app.reload();
            close();
            closeAccount();
            UI.toast(t('Account removed'));
          },
        }),
      ];
    }, { card: t('Cancel') });
  }

  // ---- one password at a time, as in Sidecar ----
  // The PIN has a step to itself, and a new password is asked for only after it. What the PIN opened
  // is held while that password is typed, but not for good: then the PIN is asked for again.
  const HOLD_MS = 5 * 60 * 1000;
  const pinStep = (submit, opened, cancel) => {
    const pin = secret({ 'data-first': '' });
    return form({
      fields: [field(tSec('Your PIN or passphrase'), pin)], submit, cancel,
      action: async () => { const typed = pin.value; await opened(typed); pin.value = ''; },
    });
  };
  const newPassword = (label, hint, submit, { redraw, close }, action) => {
    const pass = secret({ autocomplete: 'new-password' });
    const again = secret({ autocomplete: 'new-password' });
    const el = form({
      fields: [field(label, pass, hint), field(tSec('Password again'), again)], submit, cancel: close,
      action: async () => {
        if (pass.value.length < MIN_KEY_PASSWORD) return tSec('Use a password of at least 8 characters.');
        if (pass.value !== again.value) return tSec('The passwords do not match.');
        const problem = await action(pass.value);
        if (!problem) pass.value = again.value = '';
        return problem;
      },
    });
    setTimeout(() => { if (el.isConnected) redraw(); }, HOLD_MS);
    return el;
  };

  // ---- backing up one key ----
  function backupSheet(app, a, fresh) {
    sheet(tSec('Back up private key'), ({ body, close, redraw }) => {
      const show = (key) => {
        const view = h('div');
        const about = h('p.note');
        const reveal = (value, locked) => view.replaceChildren(...keyView(app, a, value, locked, redraw), h('div.buttons', null, h('button.primary', { onclick: close, 'data-done': '' }, t('Done'))));
        const pick = (kind) => {
          if (kind === 'nsec') {
            about.textContent = tSec('The plain key. It works in every Nostr app.');
            reveal(key, false);
            return;
          }
          about.textContent = tSec('Encrypted with a password you choose. Only some apps can open it.');
          view.replaceChildren(newPassword(tSec('Password for the key'), tSec('At least 8 characters. Without it the key is useless.'), tSec('Encrypt & show'), { redraw, close }, async (password) => {
            const at = view.firstChild;
            const sealed = await nip49('encrypt', [NT.nip19.decode(key).data, password]);
            if (view.firstChild === at) reveal(sealed, true); // else the other kind was picked meanwhile
          }));
        };
        pick('nsec');
        body.replaceChildren(h('div.person-line', null, ...who(a)),
          UI.choice(tSec('Kind of key'), [['nsec', 'nsec'], ['ncryptsec', 'ncryptsec']], 'nsec', pick), about, view);
        body.querySelector('.choice input').focus();
      };
      return [
        h('div.person-line', null, ...who(a)),
        h('p', null, tSec('Whoever has this key has the account, and nobody can reset it. Save it in a password manager.')),
        pinStep(tSec('Show key'), async (pin) => show((await send('COASTER_REVEAL_KEY', { pubkey: a.pubkey, pin })).nsec), fresh ? null : close),
        fresh ? UI.stack(h('button', { onclick: close, 'data-done': '' }, t('Later'))) : null,
      ];
    }, {
      card: t('Cancel'),
      // Saving the key takes away the reminder that opened this, and focus needs a place to go. When
      // the opener is still there, the sheet gives focus back to it after this.
      onClose: () => { const at = document.querySelector('.tabs [aria-current]'); if (at) at.focus(); },
    });
  }
  function keyView(app, a, key, locked, expired) {
    const saved = () => app.keysSaved([a.pubkey]).catch(UI.fault);
    const save = (label, what, ending, type, make) => h('button.icon-label', {
      title: what,
      onclick: async () => {
        try {
          const name = 'coaster-' + (locked ? 'encrypted-' : '') + 'key-' + npubOf(a).slice(0, 12) + ending;
          if (await saveFile(new Blob([make()], { type }), name)) { saved(); UI.toast(tSec('Key file saved')); }
        } catch (e) { UI.fault(e); }
      },
    }, icon('download'), h('span', null, label));
    const sheetFile = () => self.CoasterKeySheet.build({ key, locked, npub: npubOf(a), name: nameOf(a), paper: self.CoasterKeySheet.paperFor(navigator.language) });
    const files = h('div.buttons', null, save('PDF', t('Download backup sheet'), '.pdf', 'application/pdf', sheetFile),
      save('TXT', tSec('Download as a text file'), '.txt', 'text/plain;charset=utf-8', () => keyFile(a, key, locked)));
    return [
      h('div.block', null, h('div.block-label', null, locked ? tSec('Encrypted key (ncryptsec)') : tSec('Private key (nsec)')),
        UI.reveal(key, { label: locked ? tSec('Encrypted key (ncryptsec)') : tSec('Private key (nsec)'), secretName: locked ? '' : tSec('Private key'), copyLabel: tSec('Copy key'), hint: tSec('Scan to sign in on a mobile client that supports QR login.'), onCopied: saved, extra: files, expired })),
      h('p.note', null, locked ? tSec('Keep the key and its password in different places.') : tSec('Never send the key or its file to anyone, not even by email to yourself.')),
    ];
  }
  // A name is whatever the profile says, so it is kept to one line: it cannot add lines of its own.
  function keyFile(a, key, locked) {
    return [
      tSec('Nostr key backup'), '',
      tSec('Account: {{name}}', { name: nameOf(a).replace(/[\s\p{C}]+/gu, ' ').trim() }),
      tSec('Public key: {{npub}}', { npub: npubOf(a) }), '',
      locked ? tSec('Encrypted private key (needs its password):') : tSec('Private key:'), key, '',
      locked ? tSec('Whoever has this key and its password has the account. Keep them in different places.')
        : tSec('Whoever has this key has the account, and nobody can reset it. Keep this file private.'), '',
    ].join('\n');
  }
  // Asks where to put it, where the browser can: Downloads is often copied to a cloud drive.
  // False when the person changed their mind.
  async function saveFile(blob, filename) {
    if (typeof window.showSaveFilePicker === 'function') {
      try {
        const file = await window.showSaveFilePicker({ suggestedName: filename, types: [{ accept: { [blob.type.split(';')[0]]: [filename.slice(filename.lastIndexOf('.'))] } }] });
        const w = await file.createWritable();
        await w.write(blob);
        await w.close();
        return true;
      } catch (e) { if (e && e.name === 'AbortError') return false; } // anything else: an ordinary download
    }
    const url = URL.createObjectURL(blob);
    h('a', { href: url, download: filename }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return true;
  }

  // ---- adding ----
  // The first time, on a page that also says what this is. After that, a card with the same three.
  const WAYS = () => [
    ['key', t('Import a key'), t('nsec, ncryptsec or hex'), importSheet],
    ['plus', t('Create a new account'), t('A fresh key, made on this device.'), createSheet],
    ['fileText', t('Restore a vault'), t('Accounts saved from Coaster or Sidecar.'), restoreSheet],
  ];
  const addChoices = (app) => [h('p.note', null, UI.pitch()), h('ul.list.choices', null,
    WAYS().map(([sign, name, detail, open]) => h('li.item', null, h('button.item-main', { onclick: () => open(app) },
      h('span.way', null, icon(sign)), h('span.who', null, h('span.who-name', null, name), h('span.who-sub', null, detail)), icon('next')))))];
  // As in Sidecar: here and at the foot of the switcher.
  const addLabel = () => UI.footLabel('plus', t('Add account'));
  const addSheet = (app) => sheet(t('Add account'), () => h('div.buttons.stack.choices', null,
    WAYS().map(([sign, name, , open]) => h('button.icon-label', { onclick: () => open(app) }, icon(sign), h('span', null, name)))), { card: t('Cancel') });

  function createSheet(app) {
    sheet(t('Create a new account'), () => [
      h('p', null, t('The name is generated randomly. To change it, set up a profile in any Nostr app.')),
      form({
        fields: [], submit: t('Create'),
        action: async () => {
          const made = await send('COASTER_ADD_ACCOUNT', { generate: true });
          await app.reload();
          UI.closeSheets();
          UI.toast(t('Account created'));
          // The only copy of a new key is the one in this browser, so saving it comes next.
          backupSheet(app, app.state.accounts.find((a) => a.pubkey === made.pubkey), true);
        },
      }),
    ], { card: t('Cancel') });
  }

  function importSheet(app) {
    sheet(t('Import a key'), ({ body }) => {
      const key = secret({ 'data-first': '', placeholder: 'nsec1…' });
      const pass = secret();
      const passField = field(tSec('Password for this key'), pass);
      passField.hidden = true;
      key.addEventListener('input', () => { passField.hidden = !/^\s*ncryptsec1/i.test(key.value); });
      return form({
        fields: [field(tSec('Private key'), key, tSec('nsec, ncryptsec or hex')), passField],
        submit: t('Continue'),
        action: async () => {
          let value = key.value.replace(/\s+/g, ''); // copied from a sheet, an encrypted key comes in pieces
          if (/^ncryptsec1/i.test(value)) value = await openEncryptedKey(value, pass.value);
          const pubkey = pubkeyOfSecret(value);
          if (!pubkey) return tSec('That is not a private key.');
          if (app.state.accounts.some((a) => a.pubkey === pubkey)) return t('This account is already here.');
          confirm(app, body, value, pubkey);
        },
      });
    }, { card: t('Cancel') });
  }
  // Whose key it is, before it is added.
  function confirm(app, body, value, pubkey) {
    const person = h('div.person');
    const npub = h('p.mono.note', null, UI.shortNpub({ pubkey }));
    const show = (p) => person.replaceChildren(h('div.halo', null, UI.avatar({ pubkey, ...p }, 'big')), h('h2.arrived.name', { dir: 'auto' }, nameOf({ pubkey, ...p })), npub);
    // Until a profile arrives: a ring turning around the picture, and a bar where the name goes.
    person.append(h('div.halo.looking', null, UI.avatar({ pubkey }, 'big')), h('h2.placeholder', { 'aria-hidden': 'true' }), npub);
    const state = h('p.note.lookup', { role: 'status' }, t('Looking for its profile…'));
    const slow = setTimeout(() => { state.textContent = t('Still looking. Some relays are slow to answer.'); }, SLOW_MS);
    let profile = null;
    const arrived = (p) => { clearTimeout(slow); profile = p; show(p); state.textContent = ''; };
    const nothing = () => { clearTimeout(slow); show({}); state.textContent = t('No profile found. You can still add it.'); };
    self.CoasterProfiles.lookUp(pubkey, arrived).then((r) => { if (!r.profile && !profile) nothing(); }).catch(() => { if (!profile) nothing(); });
    const f = form({
      fields: [], submit: t('Add this account'),
      action: async () => {
        await send('COASTER_ADD_ACCOUNT', { secret: value, name: (profile && profile.name) || '' });
        value = '';
        await app.reload();
        UI.closeSheets();
        UI.toast(t('Account added'));
        app.refreshProfile(pubkey);
      },
    });
    body.replaceChildren(person, state, f);
    f.querySelector('.primary').focus();
  }

  // ---- vaults ----
  const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
  function vaultProblem(e) {
    switch (e.code) {
      case 'weak-password': return tSec('Use a password of at least 8 characters.');
      case 'empty': return tSec('That vault has no accounts to restore.');
      case 'missing-key': return tSec('An account is missing its key, so nothing was exported.');
      case 'not-a-vault': return tSec('That is not a vault file.');
      case 'too-new': return tSec('This vault was made by a newer version. Update, then try again.');
      case 'cannot-open': return tSec('Incorrect password, or a damaged file.');
      default: return UI.errorText(e);
    }
  }

  function exportSheet(app) {
    sheet(t('Export a vault'), ({ body, close, redraw }) => {
      const seal = (accounts) => {
        body.replaceChildren(newPassword(tSec('Password for the file'), tSec('At least 8 characters. Without it the file is useless.'), t('Export'), { redraw, close }, async (password) => {
          let file;
          try { file = await self.AccountVault.seal(accounts, password); } catch (e) { return vaultProblem(e); }
          const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
          h('a', { href: url, download: 'coaster-vault-' + today() + '.json' }).click();
          setTimeout(() => URL.revokeObjectURL(url), 60000);
          app.keysSaved(accounts.map((a) => a.pubkey)).catch(UI.fault);
          const lost = accounts.filter((a) => a.walletLost);
          body.replaceChildren(h('p', null, tn('Your vault has {{count}} account.', 'Your vault has {{count}} accounts.', accounts.length)),
            lost.length ? h('div.block', null, h('p.caution', null, icon('warn'), h('span', null, tSec('Saved without its wallet, which could not be read:'))), h('ul.people.panel-box', null, lost.map((a) => h('li', null, h('div.person-line', null, ...who(a)))))) : '',
            h('p.note', null, tSec('Keep the file and its password in different places.')),
            h('div.buttons', null, h('button.primary', { onclick: close, 'data-done': '' }, t('Done'))));
        }));
        body.querySelector('input').focus();
      };
      return [
        h('p', null, tSec('One encrypted file with every account’s key and wallet connection. It opens in Coaster and in Sidecar.')),
        pinStep(t('Continue'), async (pin) => seal(await send('COASTER_EXPORT_ALL', { pin }))),
      ];
    }, { card: t('Cancel') });
  }

  // A file dropped anywhere else on the panel would open in its place.
  const hasFiles = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  for (const type of ['dragover', 'drop']) document.addEventListener(type, (e) => { if (hasFiles(e)) e.preventDefault(); });

  // The file first, then its password. A file that is not a vault is turned away before that.
  const MAX_VAULT_BYTES = 10 * 1024 * 1024;
  function restoreSheet(app) {
    sheet(t('Restore a vault'), ({ redraw, turn, close }) => {
      const error = h('p.error', { role: 'alert' });
      const file = h('input.sr-only', { type: 'file', accept: '.json,application/json', 'data-first': '' });
      const take = async (picked) => {
        error.textContent = '';
        if (!picked) return;
        let data = null;
        try { if (picked.size <= MAX_VAULT_BYTES) data = JSON.parse(await picked.text()); } catch (_) {}
        try { self.AccountVault.check(data); } catch (e) { error.textContent = vaultProblem(e); file.value = ''; return; }
        if (error.isConnected) unlock(picked.name, data);
      };
      file.addEventListener('change', () => take(file.files[0]));
      const drop = h('label.drop', {
        ondragover: (e) => { if (hasFiles(e)) drop.classList.add('over'); },
        ondragleave: (e) => { if (!drop.contains(e.relatedTarget)) drop.classList.remove('over'); },
        ondrop: (e) => { drop.classList.remove('over'); take(e.dataTransfer.files[0]); },
      }, file, h('span.way', null, icon('fileText')), h('span.drop-title', null, t('Choose a vault file')), h('span.note', null, t('From Coaster or Sidecar')));

      function unlock(name, data) {
        const pass = secret();
        const saved = Date.parse(data.exportedAt);
        turn(h('div.panel-box.file-line', null, h('span.way', null, icon('fileText')),
          h('span.who', null, h('span.who-name', { dir: 'auto', title: name }, name),
            saved ? h('span.who-sub', null, I18N.fmtDate(saved, { dateStyle: 'medium' })) : null),
          UI.iconButton('close', t('Choose another file'), () => { redraw(); document.querySelector('.drop input').focus(); })),
        form({
          fields: [field(tSec('Password for the file'), pass, tSec('The one you chose when you saved it, not your PIN.'))],
          submit: t('Restore'),
          action: async () => {
            let accounts;
            try { accounts = await self.AccountVault.open(data, pass.value); } catch (e) { pass.select(); return vaultProblem(e); }
            const r = await send('COASTER_RESTORE', { accounts });
            pass.value = '';
            await app.reload();
            r.added.forEach((pk) => app.refreshProfile(pk));
            done(r);
          },
        }));
        pass.focus();
      }

      function done(r) {
        const line = (pk) => {
          const a = app.state.accounts.find((x) => x.pubkey === pk);
          return h('li', null, h('div.person-line', null, ...(a ? UI.who(a) : [h('span.mono', null, UI.short(pk || '?', 12, 6))])));
        };
        const part = (title, list) => (list.length ? h('div.block', null, title ? h('div.block-label', null, title) : null, h('ul.people.panel-box', null, list.map(line))) : null);
        const title = r.added.length ? h('div.person', null, icon('check'), h('h2', { tabIndex: -1 }, tn('{{count}} account restored', '{{count}} accounts restored', r.added.length))) : null;
        const ok = h('button.primary', { onclick: close, 'data-done': '' }, t('Done'));
        turn(...[title,
          part('', r.added),
          part(tSec('Restored without its wallet. Connect it again.'), r.walletFailed),
          part(t('Already here'), r.present),
          part(tSec('Could not be restored'), r.failed),
          h('div.buttons', null, ok),
        ].filter(Boolean));
        (title ? title.lastChild : ok).focus();
      }
      return [drop, error];
    }, { card: t('Cancel') });
  }

  self.PanelAccounts = { tab, fold, addSheet, addLabel, exportSheet, restoreSheet };
})();
