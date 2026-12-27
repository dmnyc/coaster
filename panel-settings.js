// Settings: when it locks, relays, backups, starting over.
(function () {
  'use strict';
  const I18N = self.SidecarI18n;
  const { t, tn, tSec } = I18N;
  const UI = self.CoasterUI;
  const { h, icon, iconButton, send, sheet, form, field, text, secret, toggle, link } = UI;
  const SIDECAR_URL = 'https://sidecar.top';
  const MIN_PIN = 8; // the same as keystore.js

  function open(app) {
    sheet(t('Settings'), ({ redraw }) => {
      const s = app.settings;
      const set = async (settings) => { app.settings = await send('COASTER_SET_SETTINGS', { settings }); UI.applyMode(app.settings); };
      const lock = h('select', { 'aria-label': tSec('Lock automatically') });
      const minutes = [5, 15, 30, 60, 240];
      if (s.autoLockMinutes && !minutes.includes(s.autoLockMinutes)) minutes.push(s.autoLockMinutes);
      lock.append(...minutes.map((m) => h('option', { value: String(m) }, m < 60 ? tn('{{count}} minute', '{{count}} minutes', m) : tn('{{count}} hour', '{{count}} hours', m / 60))),
        h('option', { value: '0' }, tSec('Browser closes')));
      lock.value = String(s.autoLockMinutes);
      lock.addEventListener('change', () => set({ autoLockMinutes: Number(lock.value) }));
      // The page is loaded again: it picks its language as it starts, before the settings are read.
      const lang = h('select', { 'aria-label': t('Language') }, h('option', { value: 'auto' }, t('Automatic (browser language)')),
        I18N.languages().map((l) => h('option', { value: l.code, lang: l.code }, l.name)));
      lang.value = s.language || 'auto';
      lang.addEventListener('change', async () => {
        try { await set({ language: lang.value }); } catch (e) { UI.fault(e); return; }
        try { localStorage.setItem(I18N.CACHE_KEY, I18N.resolveSetting(lang.value)); } catch (_) {}
        location.reload();
      });
      // Turned on, it shows what it is. Blackout has none, so there the row rests: faded, switched off
      // and not to be pressed. The choice itself is kept, and comes back with Dimmed.
      const effects = toggle(t('Zap effects'), s.zapEffects !== false, async (on) => { await set({ zapEffects: on }); if (on) self.PanelWallet.lightUp(); }, t('Soft lights when a payment goes out or comes in.'));
      const restEffects = () => {
        const dark = app.settings.appearance === 'blackout';
        const box = effects.querySelector('input');
        effects.classList.toggle('resting', dark);
        box.disabled = dark;
        box.checked = !dark && app.settings.zapEffects !== false;
      };
      restEffects();
      return [
        h('h2.group', null, t('Appearance')),
        UI.choice(t('Appearance'), [['dimmed', t('Dimmed')], ['blackout', t('Blackout')]], s.appearance === 'blackout' ? 'blackout' : 'dimmed', async (v) => { await set({ appearance: v }); restEffects(); }),
        h('div.rows', null, toggle(t('Wallet on the Accounts tab'), s.walletCard !== false, async (on) => { await set({ walletCard: on }); app.redrawTab(); }, t('The balance, Send and Receive.')),
          toggle(t('Profile pictures on zaps'), s.zapPictures !== false, async (on) => { await set({ zapPictures: on }); app.redrawTab(); }, t('Loaded from sites those people chose.')),
          effects,
          h('label.row-link.plain', null, h('span.row-link-label', null, t('Language')), UI.dropdown(lang))),
        h('h2.group', null, tSec('Security')),
        h('div.rows', null,
          h('label.row-link.plain', null, h('span.row-link-label', null, tSec('Lock after')), UI.dropdown(lock)),
          link(tSec('Change PIN'), changePin)),
        h('h2.group', null, t('Backup')),
        h('div.rows', null,
          link(t('Export a vault'), () => self.PanelAccounts.exportSheet(app)),
          link(t('Restore a vault'), () => self.PanelAccounts.restoreSheet(app))),
        h('h2.group', null, t('Connections')),
        h('div.rows', null,
          link(t('Relays'), relays),
          toggle(tSec('Pay button on web pages'), s.payCard !== false, (on) => set({ payCard: on }), t('Show on Nostr sites')),
          toggle(t('Use Coaster for Lightning'), s.weblnTakeover === true, (on) => set({ weblnTakeover: on }), t('Turn this on if another extension answers payment requests first.'))),
        h('h2.group', null, t('Coaster')),
        h('div.rows', null,
          h('div.row-link.plain', null, h('span.row-link-label', null, t('Version')), h('span.row-link-detail', null, chrome.runtime.getManifest().version)),
          link(tSec('Erase everything'), erase)),
        h('p.note.foot', null, t('Want the works?'), ' ', h('a', { href: SIDECAR_URL, target: '_blank', rel: 'noopener' }, t('Get Sidecar'))),
        h('div.family', null, UI.lockup(), h('span.divider'), UI.bySidecar()),
      ];
    }, { top: true });
  }

  function changePin() {
    sheet(tSec('Change PIN'), ({ close }) => {
      const old = secret({ 'data-first': '' });
      const pin = secret();
      const again = secret();
      return form({
        fields: [field(tSec('Current PIN or passphrase'), old), field(tSec('New PIN or passphrase'), pin, tSec('At least 8 characters. Longer is safer.')), field(tSec('New one again'), again)],
        submit: t('Save'), cancel: close,
        action: async () => {
          if (pin.value.length < MIN_PIN) return tSec('Use at least 8 characters.');
          if (pin.value !== again.value) return tSec('The new PINs do not match.');
          await send('COASTER_CHANGE_PIN', { oldPin: old.value, newPin: pin.value });
          close();
          UI.toast(tSec('PIN changed'));
        },
      });
    }, { card: t('Cancel') });
  }

  function relays() {
    sheet(t('Relays'), () => {
      const box = h('div');
      const draw = async (map) => {
        const save = async (next) => { try { await draw(await send('COASTER_SET_RELAYS', { relays: next })); return true; } catch (e) { UI.fault(e); return false; } };
        const add = text({ placeholder: 'wss://', 'aria-label': t('Relay address') });
        const check = (url, dir, label) => {
          const c = h('input', { type: 'checkbox', checked: map[url][dir] !== false });
          c.addEventListener('change', () => save({ ...map, [url]: { ...map[url], [dir]: c.checked } }));
          return h('label.check', null, c, h('span', null, label));
        };
        box.replaceChildren(
          h('p.note', null, t('Used to look up your profiles, and given to sites that ask. An account’s own relay list is always used too.')),
          h('ul.list', null, Object.keys(map).map((url) => h('li.relay', null,
            h('div.relay-line', null, h('span.relay-url', { title: url }, url.replace(/^wss:\/\//, '')),
              iconButton('trash', t('Remove {{relay}}', { relay: url }), () => { const next = { ...map }; delete next[url]; save(next); })),
            h('div.relay-line', null, check(url, 'read', t('Read')), check(url, 'write', t('Write')))))),
          form({
            fields: [field(t('Add a relay'), add)], submit: t('Add'),
            action: async () => {
              let url = add.value.trim();
              if (url && !/^wss?:\/\//i.test(url)) url = 'wss://' + url;
              try { url = new URL(url).href.replace(/\/$/, ''); } catch (_) { return t('That is not a relay address.'); }
              await save({ ...map, [url]: { read: true, write: true } });
            },
          }),
          UI.stack(h('button', { onclick: async () => { if (await save({})) UI.toast(t('Relays reset to defaults')); } }, t('Go back to the default relays'))));
      };
      send('COASTER_GET_RELAYS').then(draw).catch((e) => box.replaceChildren(h('p.error', null, UI.errorText(e))));
      return box;
    });
  }

  function erase() {
    sheet(tSec('Erase everything'), ({ close }) => eraseForm(close), { card: t('Cancel') });
  }
  // Also what a forgotten PIN comes to, so it cannot ask for one.
  function eraseForm(cancel) {
    const word = 'ERASE';
    const typed = text({ 'data-first': '', autocapitalize: 'characters' });
    return [
      h('p.caution', null, icon('warn'), h('span', null, tSec('This deletes every account, key and wallet connection from this browser. Without a backup they are gone for good.'))),
      form({
        fields: [field(tSec('Type {{word}} to confirm', { word }), typed)],
        submit: tSec('Erase everything'), danger: true, cancel,
        action: async () => {
          if (typed.value.trim().toUpperCase() !== word) return tSec('Type {{word}} to confirm', { word });
          await send('COASTER_RESET_ALL');
          UI.toastAfterReload(t('Coaster erased'));
          location.reload();
        },
      }),
    ];
  }

  self.PanelSettings = { open, eraseForm };
})();
