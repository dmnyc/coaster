// The side panel: first run, the lock, the four tabs, and the approval that covers them all.
// Each tab is its own file (panel-*.js); this one decides which is on screen.
(function () {
  'use strict';
  const I18N = self.SidecarI18n;
  const { t, tn, tSec } = I18N;
  const UI = self.CoasterUI;
  const { h, icon, iconButton, send, nameOf, sheet, form, field, secret } = UI;
  const MIN_PIN = 8; // the same as keystore.js
  const root = document.getElementById('app');
  const overlay = document.getElementById('approval');

  const TABS = [
    ['accounts', () => t('Accounts'), () => self.PanelAccounts.tab(app)],
    ['sites', () => t('Sites'), () => self.PanelSites.tab(app)],
    ['activity', () => t('Activity'), () => self.PanelSites.activityTab(app)],
    ['wallet', () => t('Wallet'), () => self.PanelWallet.tab(app)],
  ];

  const app = {
    state: null,
    settings: {},
    tab: 'accounts',
    onWallet: null, // set by the wallet tab while it is showing
    async reload() { app.state = await send('COASTER_GET_STATE'); draw(); },
    async activate(pubkey) {
      if (pubkey === app.state.activePubkey) return;
      app.state = await send('COASTER_SET_ACTIVE', { pubkey });
      draw();
      UI.say(t('{{name}} is active', { name: nameOf(app.state.accounts.find((a) => a.pubkey === pubkey)) }));
    },
    async refreshProfile(pubkey) {
      try { if (await self.CoasterProfiles.refresh(pubkey)) await app.reload(); } catch (_) { /* the next open tries again */ }
    },
    siteHere(slot) { self.PanelSites.here(app, slot).catch(() => {}); },
  };

  // ---- which screen ----
  function draw() {
    app.onWallet = null;
    const s = app.state;
    if (!s.initialized) { UI.closeSheets(); root.replaceChildren(setup(), byline()); return; }
    if (s.locked) { UI.closeSheets(); if (!root.querySelector('.unlock')) root.replaceChildren(unlock(), byline()); focusFirst(); return; }
    root.replaceChildren(header(), h('div', { id: 'bar' }), h('div', { id: 'notices' }), tabs(), h('main', { id: 'view' }, TABS.find(([id]) => id === app.tab)[2]()));
    drawBar();
    drawNotices();
  }
  const focusFirst = () => { const f = root.querySelector('[data-first]'); if (f && overlay.hidden) f.focus(); };

  const logo = () => h('img.logo', { src: 'icons/icon-small.svg', alt: '' });

  function header() {
    const active = app.state.accounts.find((a) => a.pubkey === app.state.activePubkey);
    const pill = active ? h('button.pill', { 'aria-haspopup': 'true', 'aria-expanded': 'false', onclick: () => switcher(pill) },
      UI.avatar(active, 'small'), h('span.pill-name', { dir: 'auto' }, nameOf(active)), icon('chevron')) : h('span.wordmark', null, 'Coaster');
    return h('header.top', null, logo(), pill, h('div.item-actions', null,
      iconButton('lock', tSec('Lock'), async () => { app.state = await send('COASTER_LOCK'); draw(); }),
      iconButton('gear', t('Settings'), () => self.PanelSettings.open(app))));
  }
  function switcher(pill) {
    const old = root.querySelector('.switcher');
    if (old) { old.close(); return; }
    const menu = h('div.menu.switcher', null, app.state.accounts.map((a) => {
      const on = a.pubkey === app.state.activePubkey;
      return h('button.option' + (on ? '.on' : ''), { 'aria-pressed': String(on), onclick: () => { menu.close(); app.activate(a.pubkey); } }, ...UI.who(a), on ? icon('check') : null);
    }), h('button.option', { onclick: () => { menu.close(); self.PanelAccounts.addSheet(app); } }, h('span.who', null, t('Add account'))));
    const outside = (e) => { if (!menu.contains(e.target) && !pill.contains(e.target)) menu.close(); };
    const key = (e) => { if (e.key === 'Escape') { menu.close(); pill.focus(); } };
    menu.close = () => { menu.remove(); pill.setAttribute('aria-expanded', 'false'); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key); };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key);
    pill.setAttribute('aria-expanded', 'true');
    pill.parentElement.append(menu);
    (menu.querySelector('.on') || menu.firstElementChild).focus();
  }

  function tabs() {
    return h('nav.tabs', { 'aria-label': t('Sections') }, TABS.map(([id, label]) =>
      h('button', { 'aria-current': id === app.tab ? 'page' : null, onclick: () => { app.tab = id; draw(); root.querySelector('.tabs [aria-current]').focus(); } }, label())));
  }

  // "by Sidecar" at the foot of the screens that stand in for the whole app.
  function byline() {
    const [before, after] = t('by {{sidecar}}').split('{{sidecar}}');
    return h('footer', null, h('div.byline', null, before, h('span.sidecar-logo', { role: 'img', 'aria-label': 'Sidecar' }), after), version());
  }

  // Fades in, stays long enough to read, and fades out. It comes back under the pointer or with
  // focus, and a click selects it, for anyone reporting a panel that will not open.
  const VERSION_MS = 4000;
  function version() {
    const el = h('span.version', { tabIndex: 0 }, t('Version {{version}}', { version: chrome.runtime.getManifest().version }));
    const select = () => getSelection().selectAllChildren(el);
    el.addEventListener('focus', select);
    el.addEventListener('click', select);
    el.addEventListener('blur', () => getSelection().removeAllRanges());
    setTimeout(() => el.classList.add('shown'), 50);
    setTimeout(() => el.classList.remove('shown'), VERSION_MS);
    return h('div.version-row', null, el);
  }

  // ---- first run ----
  function setup() {
    const pin = secret({ 'data-first': '' });
    const again = secret();
    const el = h('main.setup', null, h('img.mark', { src: 'icons/icon.svg', alt: '' }), h('h1', null, t('Welcome to Coaster')),
      h('p', null, tSec('Choose a PIN or passphrase. It locks your keys on this device, and nobody can recover it for you.')),
      form({
        fields: [field(tSec('PIN or passphrase'), pin, tSec('At least 8 characters. Longer is safer.')), field(tSec('Again'), again)],
        submit: t('Continue'),
        action: async () => {
          if (pin.value.length < MIN_PIN) return tSec('Use at least 8 characters.');
          if (pin.value !== again.value) return tSec('They do not match.');
          app.state = await send('COASTER_INIT', { pin: pin.value });
          draw();
        },
      }));
    setTimeout(() => pin.focus());
    return el;
  }

  // ---- locked ----
  function unlock() {
    const pin = secret({ 'data-first': '', 'aria-label': tSec('PIN or passphrase'), placeholder: tSec('PIN or passphrase') });
    return h('main.setup.unlock', null, h('div.lockup', { role: 'img', 'aria-label': 'Coaster' }, h('img.mark', { src: 'icons/icon.svg', alt: '' }), h('span.coaster-name')),
      h('h1.sr-only', null, tSec('Locked')),
      form({
        joined: { input: pin, icon: 'unlock' }, submit: tSec('Unlock'),
        action: async () => {
          const r = await send('COASTER_UNLOCK', { pin: pin.value });
          pin.value = '';
          pin.focus();
          if (r.status === 'wiped') { await app.reload(); return; }
          if (r.status !== 'ok') return UI.unlockProblem(r);
          app.state = r.state;
          draw();
        },
      }),
      h('button.link', { onclick: () => sheet(tSec('Forgot your PIN?'), ({ close }) => [
        h('p', null, tSec('Nobody can reset it. You can erase Coaster and bring your accounts back from their keys or a vault.')), ...self.PanelSettings.eraseForm(close)]) }, tSec('Forgot your PIN?')));
  }

  // ---- signing without asking, and how to stop it ----
  let barTimer = null;
  async function drawBar() {
    clearTimeout(barTimer);
    const bar = document.getElementById('bar');
    if (!bar) return;
    const list = await send('COASTER_GET_RELAX').catch(() => []);
    if (!bar.isConnected) return;
    bar.replaceChildren(...list.map((g) => {
      const a = app.state.accounts.find((x) => x.pubkey === g.pubkey);
      const left = Math.max(1, Math.ceil((g.expiresAt - Date.now()) / 60000));
      return h('div.bar', null, h('span', null, tn('Signing on {{host}} as {{name}} without asking, {{count}} more minute', 'Signing on {{host}} as {{name}} without asking, {{count}} more minutes', left, { host: g.host, name: a ? nameOf(a) : '' })),
        h('button', { onclick: async () => { await send('COASTER_REVOKE_RELAX', { host: g.host, pubkey: g.pubkey }); drawBar(); } }, t('End')));
    }));
    if (list.length) barTimer = setTimeout(drawBar, 20000);
  }

  // ---- things worth saying once ----
  async function drawNotices() {
    const slot = document.getElementById('notices');
    if (!slot) return;
    const { coaster_other_signer: other } = await chrome.storage.local.get('coaster_other_signer');
    const out = [];
    if (other && !other.dismissed) {
      out.push(notice(t('Another signer extension is also running, and sites may ask it instead. Turn one of them off.'), async () => {
        await chrome.storage.local.set({ coaster_other_signer: { ...other, dismissed: true } });
        drawNotices();
      }));
    }
    if (interrupted.length) {
      out.push(notice(tn('{{count}} request was cut off before you answered. Go back to the site and try again.', '{{count}} requests were cut off before you answered. Go back to the site and try again.', interrupted.length),
        () => send('COASTER_DISMISS_INTERRUPTED').then(drawApproval)));
    }
    if (slot.isConnected) slot.replaceChildren(...out);
  }
  const notice = (text, dismiss) => h('div.bar.notice', null, h('span', null, text), iconButton('close', t('Dismiss'), dismiss));

  // ---- approvals ----
  let card = null;
  let shownKey = '';
  let interrupted = [];
  let drawing = Promise.resolve();
  // In turn, so an older answer from the worker can never paint over a newer one.
  function drawApproval() { drawing = drawing.then(paintApproval).catch(() => {}); return drawing; }
  async function paintApproval() {
    const view = await send('COASTER_GET_PENDING');
    interrupted = view.interrupted;
    drawNotices();
    const head = view.head;
    const key = head ? head.groupIds.join() : '';
    if (key !== shownKey) {
      shownKey = key;
      if (card) { card.destroy(); card = null; }
      overlay.hidden = !head;
      if (head) {
        const slot = h('div.approval-card');
        overlay.replaceChildren(h('div.waiting'), slot);
        card = self.ApprovalCard.draw(slot, { ids: head.groupIds, data: head.data, members: head.members });
        send('COASTER_APPROVAL_SHOWN', { id: head.id }).catch(() => {});
      } else {
        overlay.replaceChildren();
        // An approval may have unlocked the keystore.
        app.reload();
      }
      UI.cover();
    }
    const waiting = overlay.querySelector('.waiting');
    if (waiting) {
      waiting.replaceChildren(...(view.waiting.length ? [h('span', null, tn('{{count}} more waiting', '{{count}} more waiting', view.waiting.length)),
        h('button.link', { onclick: () => send('COASTER_REJECT_ALL_PENDING').catch(() => {}) }, t('Reject all'))] : []));
    }
  }

  // ---- the worker ----
  // Chrome stops the worker when it is idle and ends this port with it. Connecting again
  // starts it, so an open panel is always there to be asked.
  function connect() {
    const port = chrome.runtime.connect({ name: 'sidepanel' });
    port.onMessage.addListener((m) => { if (m && m.type === 'COASTER_QUEUE_UPDATED') drawApproval(); });
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; setTimeout(connect, 500); });
    chrome.windows.getCurrent().then((w) => port.postMessage({ type: 'panelWindow', windowId: w.id })).catch(() => {});
    drawApproval();
  }
  chrome.runtime.onMessage.addListener((m) => {
    if (!m || m.type !== 'COASTER_EVENT') return;
    if (m.event === 'locked') { if (card) recheckLock(); app.reload(); }
    if (m.event === 'unlocked' && app.state && app.state.locked && overlay.hidden) app.reload();
    if (m.event === 'relaxStarted') drawBar();
    if (m.event === 'walletChanged' && app.onWallet) app.onWallet();
  });
  // Showing an npub needs no PIN even when locked, so the worker says which this is.
  async function recheckLock() {
    const { head } = await send('COASTER_GET_PENDING');
    if (head && head.data.needUnlock && card) card.needPin();
  }

  // The tab in front changed, so the line about its site may be wrong.
  const siteChanged = () => {
    if (!app.state || app.state.locked || UI.currentHost === undefined) return;
    const slot = document.querySelector('#view > div:first-child');
    if (app.tab === 'accounts' && app.state.accounts.length && slot) app.siteHere(slot);
  };
  chrome.tabs.onActivated.addListener(siteChanged);
  chrome.tabs.onUpdated.addListener((id, info) => { if (info.url || info.status === 'complete') siteChanged(); });

  // Using the panel counts as being here, at most once every 20 seconds.
  let lastPing = 0;
  for (const type of ['pointerdown', 'keydown']) {
    document.addEventListener(type, () => {
      if (Date.now() - lastPing < 20000 || !app.state || app.state.locked) return;
      lastPing = Date.now();
      send('COASTER_ACTIVITY_PING').catch(() => {});
    }, true);
  }

  async function start() {
    await I18N.ready;
    I18N.applyDom();
    [app.settings, app.state] = await Promise.all([send('COASTER_GET_SETTINGS'), send('COASTER_GET_STATE')]);
    UI.applyMode(app.settings);
    draw();
    connect();
    // One at a time: a dozen accounts at once would open every relay a dozen times.
    for (const a of app.state.accounts) await app.refreshProfile(a.pubkey);
  }
  start().catch((e) => root.replaceChildren(h('main.setup', null, h('p.error', null, UI.errorText(e)), h('button', { onclick: () => location.reload() }, t('Try again')))));
})();
