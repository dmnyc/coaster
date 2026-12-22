// Accounts: the list, one account's page, adding, backing up and restoring.
(function () {
  'use strict';
  const { t, tn, tSec } = self.SidecarI18n;
  const UI = self.CoasterUI;
  const { h, icon, iconButton, send, nameOf, who, npubOf, sheet, form, field, text, secret, copyIcon, copyButton, link } = UI;
  const NT = self.NostrTools;
  const MIN_KEY_PASSWORD = 8;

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
  function tab(app) {
    const { accounts, activePubkey } = app.state;
    if (!accounts.length) return [h('div.empty', null, h('h2', null, t('Add your first account')), h('p.note', null, t('Bring a key you already have, or make a new one.'))), ...addChoices(app)];
    const list = h('ul.list');
    let dragged = null;
    const rows = accounts.map((a) => {
      const on = a.pubkey === activePubkey;
      const li = h('li.item' + (on ? '.on' : ''), { draggable: accounts.length > 1 },
        h('button.item-main', {
          'aria-pressed': String(on),
          onclick: () => app.activate(a.pubkey),
        }, ...who(a), on ? h('span.tag', null, t('Active')) : null),
        h('div.item-actions', null, iconButton('more', t('Options for {{name}}', { name: nameOf(a) }), () => accountSheet(app, a.pubkey))));
      li.dataset.pubkey = a.pubkey;
      li.addEventListener('dragstart', (e) => { dragged = li; e.dataTransfer.effectAllowed = 'move'; li.classList.add('dragging'); });
      li.addEventListener('dragover', (e) => {
        if (!dragged || dragged === li) return;
        e.preventDefault();
        const box = li.getBoundingClientRect();
        list.insertBefore(dragged, e.clientY < box.top + box.height / 2 ? li : li.nextSibling);
      });
      li.addEventListener('dragend', () => {
        li.classList.remove('dragging');
        dragged = null;
        const order = [...list.children].map((x) => x.dataset.pubkey);
        if (order.join() !== app.state.accounts.map((x) => x.pubkey).join()) reorder(app, order);
      });
      return li;
    });
    list.append(...rows);
    const here = h('div');
    app.siteHere(here);
    return [here, list, h('div.buttons', null, h('button', { onclick: () => addSheet(app) }, t('Add account')))];
  }
  async function reorder(app, pubkeys) {
    await send('COASTER_REORDER_ACCOUNTS', { pubkeys }).catch(UI.fault);
    await app.reload();
  }

  // ---- one account ----
  function accountSheet(app, pubkey) {
    sheet(t('Account'), ({ close, redraw }) => {
      const all = app.state.accounts;
      const a = all.find((x) => x.pubkey === pubkey);
      if (!a) return h('p', null, t('This account was removed.'));
      const at = all.indexOf(a);
      const move = (by) => async () => {
        const order = all.map((x) => x.pubkey);
        order.splice(at + by, 0, ...order.splice(at, 1));
        await reorder(app, order);
        redraw();
      };
      const up = iconButton('up', t('Move up'), move(-1));
      const down = iconButton('down', t('Move down'), move(1));
      up.disabled = at === 0;
      down.disabled = at === all.length - 1;
      const npub = npubOf(a);
      return [
        h('div.person', null, UI.avatar(a, 'big'), h('h2', { dir: 'auto' }, nameOf(a))),
        h('div.npub-row', null, h('span.mono', null, UI.short(npub, 14, 10)), copyIcon(npub, t('Copy npub'))),
        UI.qr(npub, t('QR code of this npub')),
        h('div.rows', null,
          link(t('Rename'), () => renameSheet(app, a, redraw)),
          link(tSec('Back up key'), () => backupSheet(a)),
          all.length > 1 ? h('div.row-link.plain', null, h('span.row-link-label', null, t('Position')), h('div.item-actions', null, up, down)) : null,
          link(t('Remove account'), () => removeSheet(app, a, close))),
      ];
    });
  }

  function renameSheet(app, a, done) {
    sheet(t('Rename'), ({ close }) => {
      const name = text({ value: a.name, maxLength: 60, 'data-first': '' });
      return form({
        fields: [field(t('Name'), name, t('Only shown in Coaster. Leave it empty to use the name from your profile.'))],
        submit: t('Save'), cancel: close,
        action: async () => {
          await send('COASTER_RENAME_ACCOUNT', { pubkey: a.pubkey, name: name.value });
          await app.reload();
          if (!name.value.trim()) app.refreshProfile(a.pubkey);
          done();
          close();
        },
      });
    });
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
    });
  }

  // ---- backing up one key ----
  function backupSheet(a, fresh) {
    sheet(tSec('Back up key'), ({ body, close }) => {
      const pin = secret({ 'data-first': '' });
      return [
        h('div.person-line', null, ...who(a)),
        h('p', null, tSec('Whoever has this key has the account, and nobody can reset it. Save it in a password manager.')),
        form({
          fields: [field(tSec('PIN or passphrase'), pin)],
          submit: tSec('Show key'), cancel: fresh ? null : close,
          action: async () => {
            const { nsec } = await send('COASTER_REVEAL_KEY', { pubkey: a.pubkey, pin: pin.value });
            pin.value = '';
            body.replaceChildren(h('div.person-line', null, ...who(a)), ...keyView(nsec),
              h('div.buttons', null, h('button.primary', { onclick: close }, t('Done'))));
          },
        }),
        fresh ? h('button.link', { onclick: close }, t('Later')) : null,
      ];
    });
  }
  function keyView(nsec) {
    const box = h('div.secret-text.mono', null, nsec);
    const pass = secret();
    const again = secret();
    const out = h('div');
    return [
      h('div.block', null, h('div.block-label', null, tSec('Private key')), box, h('div.buttons', null, copyButton(nsec, tSec('Copy key'), true))),
      h('details', null, h('summary', null, tSec('Copy it protected by a password')),
        form({
          fields: [field(tSec('Password'), pass, tSec('At least 8 characters. You need it to use this copy.')), field(tSec('Password again'), again)],
          submit: tSec('Encrypt'),
          action: async () => {
            if (pass.value.length < MIN_KEY_PASSWORD) return tSec('Use a password of at least 8 characters.');
            if (pass.value !== again.value) return tSec('The passwords do not match.');
            const locked = await nip49('encrypt', [NT.nip19.decode(nsec).data, pass.value]);
            pass.value = again.value = '';
            out.replaceChildren(h('div.secret-text.mono', null, locked), h('div.buttons', null, copyButton(locked, tSec('Copy encrypted key'))));
          },
        }), out),
    ];
  }

  // ---- adding ----
  const addChoices = (app) => [h('div.rows', null,
    link(t('Import a key'), () => importSheet(app)),
    link(t('Create a new account'), () => createSheet(app)),
    link(t('Restore a vault'), () => restoreSheet(app), t('From Coaster or Sidecar')))];
  const addSheet = (app) => sheet(t('Add account'), () => addChoices(app));

  function createSheet(app) {
    sheet(t('Create a new account'), () => {
      const name = text({ maxLength: 60, 'data-first': '' });
      return form({
        fields: [field(t('Name'), name, t('Only shown in Coaster. You can set up a public profile in any Nostr app.'))],
        submit: t('Create'),
        action: async () => {
          const made = await send('COASTER_ADD_ACCOUNT', { generate: true, name: name.value.trim() });
          if (name.value.trim()) await send('COASTER_RENAME_ACCOUNT', { pubkey: made.pubkey, name: name.value });
          await app.reload();
          UI.closeSheets();
          UI.toast(t('Account created'));
          // The only copy of a new key is the one in this browser, so saving it comes next.
          backupSheet(app.state.accounts.find((a) => a.pubkey === made.pubkey), true);
        },
      });
    });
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
          let value = key.value.trim();
          if (/^ncryptsec1/i.test(value)) value = await openEncryptedKey(value, pass.value);
          const pubkey = pubkeyOfSecret(value);
          if (!pubkey) return tSec('That is not a private key.');
          if (app.state.accounts.some((a) => a.pubkey === pubkey)) return t('This account is already here.');
          confirm(app, body, value, pubkey);
        },
      });
    });
  }
  // Whose key it is, before it is added.
  function confirm(app, body, value, pubkey) {
    const person = h('div.person');
    const show = (p) => person.replaceChildren(UI.avatar({ pubkey, ...p }, 'big'), h('h2', { dir: 'auto' }, nameOf({ pubkey, ...p })), h('p.mono.note', null, UI.shortNpub({ pubkey })));
    show({});
    const state = h('p.note', { role: 'status' }, t('Looking for its profile…'));
    let found = null;
    self.CoasterProfiles.lookUp(pubkey).then((r) => {
      found = r;
      if (r.profile) show(r.profile);
      state.textContent = r.profile ? '' : t('No profile found. You can still add it.');
    }).catch(() => { state.textContent = t('No profile found. You can still add it.'); });
    const f = form({
      fields: [], submit: t('Add this account'),
      action: async () => {
        await send('COASTER_ADD_ACCOUNT', { secret: value, name: (found && found.profile && found.profile.name) || '' });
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

  function exportSheet() {
    sheet(t('Export a vault'), ({ body, close }) => {
      const pass = secret({ 'data-first': '' });
      const again = secret();
      const pin = secret();
      return [
        h('p', null, tSec('One encrypted file with every account’s key and wallet connection. It opens in Coaster and in Sidecar.')),
        form({
          fields: [field(tSec('Password for the file'), pass, tSec('At least 8 characters. Without it the file is useless.')), field(tSec('Password again'), again), field(tSec('Your PIN or passphrase'), pin)],
          submit: t('Export'),
          action: async () => {
            if (pass.value.length < self.AccountVault.MIN_PASSWORD) return tSec('Use a password of at least 8 characters.');
            if (pass.value !== again.value) return tSec('The passwords do not match.');
            const accounts = await send('COASTER_EXPORT_ALL', { pin: pin.value });
            let file;
            try { file = await self.AccountVault.seal(accounts, pass.value); } catch (e) { return vaultProblem(e); }
            const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
            h('a', { href: url, download: 'coaster-vault-' + today() + '.json' }).click();
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            body.replaceChildren(h('p', null, tn('Your vault has {{count}} account.', 'Your vault has {{count}} accounts.', accounts.length)),
              h('p.note', null, tSec('Keep the file and its password in different places.')),
              h('div.buttons', null, h('button.primary', { onclick: close }, t('Done'))));
          },
        }),
      ];
    });
  }

  function restoreSheet(app) {
    sheet(t('Restore a vault'), ({ body }) => {
      const file = h('input', { type: 'file', accept: '.json,application/json', 'data-first': '' });
      const pass = secret();
      return form({
        fields: [field(t('Vault file'), file, t('From Coaster or Sidecar')), field(tSec('Password for the file'), pass)],
        submit: t('Restore'),
        action: async () => {
          if (!file.files[0]) return t('Choose a vault file.');
          let accounts;
          try {
            let data = null;
            try { data = JSON.parse(await file.files[0].text()); } catch (_) {}
            accounts = await self.AccountVault.open(data, pass.value);
          } catch (e) { return vaultProblem(e); }
          const r = await send('COASTER_RESTORE', { accounts });
          pass.value = '';
          await app.reload();
          r.added.forEach((pk) => app.refreshProfile(pk));
          const names = (list) => list.map((pk) => { const a = app.state.accounts.find((x) => x.pubkey === pk); return h('li', { dir: 'auto' }, a ? nameOf(a) : UI.short(pk || '?', 12, 6)); });
          const part = (title, list) => (list.length ? h('div.block', null, h('div.block-label', null, title), h('ul.plain-list', null, names(list))) : null);
          body.replaceChildren(...[
            part(tn('{{count}} account restored', '{{count}} accounts restored', r.added.length), r.added),
            part(t('Already here'), r.present),
            part(tSec('Could not be restored'), r.failed),
            part(tSec('Restored without its wallet. Connect it again.'), r.walletFailed),
            h('div.buttons', null, h('button.primary', { onclick: UI.closeSheets }, t('Done'))),
          ].filter(Boolean));
        },
      });
    });
  }

  self.PanelAccounts = { tab, addSheet, exportSheet, restoreSheet };
})();
