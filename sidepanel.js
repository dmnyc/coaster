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
    ['activity', () => t('Activity'), () => self.PanelSites.activityTab(app)],
    ['sites', () => t('Sites'), () => self.PanelSites.tab(app)],
    ['wallet', () => t('Wallet'), () => self.PanelWallet.tab(app)],
  ];

  const app = {
    state: null,
    settings: {},
    tab: 'accounts',
    onWallet: null, // set by the wallet tab while it is showing
    unsaved: [], // accounts whose only key is the one in this browser
    async reload() { [app.state, app.unsaved] = await Promise.all([send('COASTER_GET_STATE'), send('COASTER_UNSAVED_KEYS')]); draw(); },
    show(id) { const b = root.querySelector('.tabs [data-tab="' + id + '"]'); b.click(); b.focus(); },
    redrawTab() { if (document.getElementById('view')) drawTab(); },
    async keysSaved(pubkeys) {
      if (!pubkeys.some((pk) => app.unsaved.includes(pk))) return;
      app.unsaved = await send('COASTER_KEYS_SAVED', { pubkeys });
      if (app.tab === 'accounts') app.redrawTab();
    },
    async activate(pubkey) {
      if (pubkey === app.state.activePubkey) return;
      app.state = await send('COASTER_SET_ACTIVE', { pubkey });
      draw();
      UI.toast(t('Switched to {{name}}', { name: nameOf(app.state.accounts.find((a) => a.pubkey === pubkey)) }));
      offerReload().catch(() => {});
    },
    async refreshProfile(pubkey) {
      try { if (await self.CoasterProfiles.refresh(pubkey)) await app.reload(); } catch (_) { /* the next open tries again */ }
    },
    siteHere(slot) { self.PanelSites.here(app, slot).catch(() => {}); },
  };

  // ---- which screen ----
  // A key or a wallet connection does not wait in a form that has left the screen.
  const emptyFields = () => { for (const f of root.querySelectorAll('main input')) f.value = ''; };
  function draw() {
    app.onWallet = null;
    drawBar();
    const s = app.state;
    if (!s.initialized) { UI.closeSheets(); root.replaceChildren(setup(), byline()); return; }
    if (s.locked) { endOffer(); UI.closeSheets(); if (!root.querySelector('.unlock')) { emptyFields(); root.replaceChildren(unlock(), byline()); } focusFirst(); return; }
    const at = document.activeElement;
    root.replaceChildren(header(), h('div', { id: 'notices' }), tabs(), offer, h('main', { id: 'view' }));
    drawTab();
    // A form that was kept (the wallet connection being typed) keeps its place too.
    if (root.contains(at) && document.activeElement !== at) at.focus();
    drawNotices();
  }
  // As in Sidecar: a site goes on as the account it signed in with until it asks again, and most ask
  // when they load. After a switch, one tap reloads the site in front.
  const OFFER_MS = 30000;
  const offer = h('div.offer-reload', { hidden: true });
  let offerTimer = null;
  let offered = null; // the tab it is about
  function endOffer() { clearTimeout(offerTimer); offer.hidden = true; offered = null; }
  async function offerReload() {
    endOffer();
    const tab = await UI.frontTab();
    const host = self.SidecarPrivateHost.siteKey(tab.url);
    if (!host || !(await send('COASTER_GET_SITES')).some((s) => s.host === host && s.pinned)) return;
    offered = tab.id;
    offer.replaceChildren(
      h('button.primary.icon-label', { title: t('Reload {{host}}', { host }), onclick: () => { chrome.tabs.reload(tab.id).catch(() => {}); endOffer(); } }, icon('refresh'), h('span', null, t('Reload client window'))),
      iconButton('close', t('Dismiss'), endOffer));
    offer.hidden = false;
    offerTimer = setTimeout(endOffer, OFFER_MS);
  }

  // Only what is under the tabs, so changing tab leaves the header and its picture alone.
  function drawTab() {
    app.onWallet = null;
    if (app.tab !== 'accounts') self.PanelAccounts.fold();
    const view = document.getElementById('view');
    view.replaceChildren(h('div.view-body', null, news(), TABS.find(([id]) => id === app.tab)[2]()),
      h('button.lockup', { title: t('About Coaster'), 'aria-label': t('About Coaster'), onclick: about }, ...logo()));
    view.scrollTop = 0;
  }
  // As in Sidecar: after an update, a card at the top of every tab says which version this is and
  // offers its notes. The worker writes it, for an update only, never a first install. It stays until
  // it is closed or its link is used, since a panel that was opened is not a card that was read.
  let update = null; // { to, from }
  function news() {
    if (!update || !update.to) return null;
    const done = () => { update = null; el.remove(); chrome.storage.local.remove('versionCard').catch(() => {}); };
    const el = h('section.news', { 'aria-labelledby': 'news-title' },
      h('h2.news-title', { id: 'news-title' }, icon('sparkle'), h('span', null, t('Updated to {{version}}', { version: update.to }))),
      h('div.news-row', null,
        update.from ? h('p', null, t('You were on {{version}}.', { version: update.from })) : null,
        h('a', { href: SITE + '/coaster/releases#v' + update.to, target: '_blank', rel: 'noopener noreferrer', onclick: done }, t('See what’s new →'))),
      iconButton('close', t('Dismiss'), done));
    return el;
  }
  const readNews = async () => { update = (await chrome.storage.local.get('versionCard').catch(() => ({}))).versionCard || null; };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.versionCard || !changes.versionCard.newValue) return;
    update = changes.versionCard.newValue;
    const body = root.querySelector('.view-body');
    if (!body) return;
    body.querySelector('.news')?.remove();
    body.prepend(news());
  });
  const focusFirst = () => { const f = root.querySelector('[data-first]'); if (f && overlay.hidden) f.focus(); };

  // The horizontal logo: at the foot of every tab, and at the top of setup and the lock screen.
  const { logo, lockup, bySidecar } = UI;

  // Behind the logo at the foot of every tab.
  const SITE = 'https://sidecar.top';
  const CREATOR = 'npub1aeh2zw4elewy5682lxc6xnlqzjnxksq303gwu2npfaxd49vmde6qcq4nwx';
  // The Bitcoin block current when Coaster's first commit was written (2026-12-22 13:11 UTC), as
  // mempool.space places it. Sidecar's About has its own.
  const ESTABLISHED_BLOCK = 981174;
  function about() {
    const away = (href, ...inside) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, ...inside);
    // The commit is in version.js, which a folder loaded without running scripts/stamp-version.mjs lacks.
    const v = t('Version {{version}}', { version: chrome.runtime.getManifest().version }) + (self.COASTER_COMMIT ? ' (' + self.COASTER_COMMIT + ')' : '');
    const creator = away('https://jumble.social/users/' + CREATOR, h('bdi', null, '@The Daniel'));
    // The name on their profile now, in place of the one written here once a relay answers.
    const pubkey = self.NostrTools.nip19.decode(CREATOR).data;
    const showName = () => { const name = self.CoasterProfiles.nameFor(pubkey); if (name) creator.firstChild.textContent = '@' + name.replace(/^@/, ''); };
    showName();
    self.CoasterProfiles.names([pubkey], showName).catch(() => {});
    const [before, after] = t('Created by {{creator}}').split('{{creator}}');
    const s = sheet(t('About'), () => h('div.about-page', null,
      lockup(),
      h('p', null, UI.pitch()),
      h('p.note', null, before, creator, after),
      // Ungrouped: a block height is something people look up, written as explorers write it.
      h('p.note.about-established', null, away('https://mempool.space/block/' + ESTABLISHED_BLOCK, t('Established at block {{height}}', { height: String(ESTABLISHED_BLOCK) }))),
      h('div.about-version', null, h('span', null, v), UI.copyIcon(v, t('Copy version'))),
      h('div.about-links', null, away(SITE + '/coaster', t('Website')), away('https://github.com/dmnyc/coaster', 'GitHub'), away(SITE + '/coaster/feedback', t('Support'))),
      away(SITE, bySidecar())), { card: t('Close') });
    s.el.querySelector('h1').classList.add('sr-only'); // the logo says it
  }

  // The guide, in a browser tab. Asked for again, it comes back in the same one, as in Sidecar.
  let helpTab = null;
  async function openHelp() {
    const url = chrome.runtime.getURL('help.html');
    try {
      if (helpTab != null) {
        const tab = await chrome.tabs.update(helpTab, { active: true, url });
        await chrome.windows.update(tab.windowId, { focused: true });
        return;
      }
    } catch (_) { /* closed since */ }
    helpTab = (await chrome.tabs.create({ url })).id;
  }

  function header() {
    const active = app.state.accounts.find((a) => a.pubkey === app.state.activePubkey);
    const pill = active ? h('button.pill', { 'aria-haspopup': 'true', 'aria-expanded': 'false', onclick: () => switcher(pill) },
      UI.avatar(active, 'small'), h('span.pill-name.name', { dir: 'auto' }, nameOf(active)), icon('chevron')) : null;
    return h('header.top', null, pill, h('div.item-actions', null,
      iconButton('info', t('Help'), openHelp),
      iconButton('sliders', t('Settings'), () => self.PanelSettings.open(app)),
      iconButton('lock', tSec('Lock'), async () => { app.state = await send('COASTER_LOCK'); draw(); UI.toast(tSec('Locked')); })));
  }
  function switcher(pill) {
    const old = root.querySelector('.switcher');
    if (old) { old.close(); return; }
    const menu = h('div.menu.switcher', null, app.state.accounts.map((a) => {
      const on = a.pubkey === app.state.activePubkey;
      const press = h('button.option' + (on ? '.on' : ''), { 'aria-pressed': String(on), onclick: on ? () => menu.close() : null }, ...UI.who(a), on ? icon('check') : null);
      const row = h('div.option-row', null, press);
      if (!on) UI.twoTaps(row, press, null, t('Switch to {{name}}?', { name: nameOf(a) }), () => { menu.close(); app.activate(a.pubkey); });
      return row;
    }), h('button.option.foot-btn', { onclick: () => { menu.close(); self.PanelAccounts.addSheet(app); } }, ...self.PanelAccounts.addLabel()));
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
    const line = h('span.tab-line', { 'aria-hidden': 'true' });
    const nav = h('nav.tabs', { 'aria-label': t('Sections') }, line, TABS.map(([id, label]) =>
      h('button', {
        'aria-current': id === app.tab ? 'page' : null,
        'data-tab': id,
        onclick: (e) => {
          emptyFields();
          app.tab = id;
          nav.querySelector('[aria-current]').removeAttribute('aria-current');
          e.currentTarget.setAttribute('aria-current', 'page');
          place(true);
          drawTab();
        },
      }, label())));
    // One line that travels to the tab picked, as wide as its word, as in Sidecar. It slides for
    // a click only: when the panel is drawn or dragged wider it is simply there.
    function place(slide) {
      const tab = nav.querySelector('[aria-current]');
      const word = document.createRange();
      word.selectNodeContents(tab);
      const box = word.getBoundingClientRect();
      if (!box.width) return;
      line.classList.toggle('slides', slide);
      line.style.transform = 'translateX(' + (box.left - nav.getBoundingClientRect().left) + 'px)';
      line.style.width = box.width + 'px';
    }
    new ResizeObserver(() => place(false)).observe(nav);
    return nav;
  }

  // "by Sidecar" at the foot of the screens that stand in for the whole app.
  function byline() {
    return h('footer', null, bySidecar(), version());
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
    const el = h('main.setup', null, lockup(), h('h1', null, t('Welcome')),
      h('p', null, tSec('Choose a PIN or passphrase. It locks your keys on this device, and nobody can recover it for you.')),
      form({
        fields: [field(tSec('PIN or passphrase'), pin, tSec('At least 8 characters. Longer is safer.')), field(tSec('Again'), again)],
        submit: t('Continue'),
        action: async () => {
          if (pin.value.length < MIN_PIN) return tSec('Use at least 8 characters.');
          if (pin.value !== again.value) return tSec('They do not match.');
          app.state = await send('COASTER_INIT', { pin: pin.value });
          draw();
          UI.toast(t('Keystore created'));
        },
      }));
    setTimeout(() => pin.focus());
    return el;
  }

  // ---- locked ----
  function unlock() {
    const pin = secret({ 'data-first': '', 'aria-label': tSec('PIN or passphrase'), placeholder: tSec('PIN or passphrase') });
    return h('main.setup.unlock', null, lockup(),
      h('h1.sr-only', null, tSec('Locked')),
      UI.whyLocked(),
      form({
        joined: { input: pin, icon: 'unlock' }, submit: tSec('Unlock'),
        action: async () => {
          const r = await send('COASTER_UNLOCK', { pin: pin.value });
          pin.value = '';
          pin.focus();
          if (r.status === 'wiped') { await app.reload(); UI.toast(tSec('Too many attempts. All data on this device was erased.'), 'error'); return; }
          if (r.status !== 'ok') return UI.unlockProblem(r);
          app.state = r.state;
          draw();
        },
      }),
      h('button.link', { onclick: () => sheet(tSec('Forgot your PIN?'), ({ close }) => [
        h('p', null, tSec('Nobody can reset it. You can erase Coaster and bring your accounts back from their keys or a vault.')), ...self.PanelSettings.eraseForm(close)], { card: t('Cancel') }) }, tSec('Forgot your PIN?')));
  }

  // ---- signing without asking, and how to stop it ----
  // Sidecar's bar, doing what it does there: along the bottom of every screen but an approval, with
  // the account, the site, the time left, Restart and End. The worker says what is running; once a
  // second only the clock is drawn again.
  const bar = document.getElementById('timer');
  let timers = []; // [{ host, pubkey, expiresAt, duration }], soonest first
  let timerTick = null;
  let othersOpen = false;
  const timerName = (g) => { const a = app.state.accounts.find((x) => x.pubkey === g.pubkey); return a ? nameOf(a) : t('your account'); };
  const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return [Math.floor(s / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':'); };
  async function endTimers(list) {
    for (const g of list) await send('COASTER_REVOKE_RELAX', { host: g.host, pubkey: g.pubkey }).catch(UI.fault);
    await drawBar();
  }
  // The dot, whose timer it is, and where.
  const timerWho = (g) => [h('span.timer-dot'), h('span.timer-who', null, h('bdi', { className: 'timer-name name' }, timerName(g)), h('span', null, '·'), h('bdi', { className: 'timer-host', title: g.host }, g.host))];

  async function drawBar() {
    timers = app.state && app.state.initialized && !app.state.locked ? await send('COASTER_GET_RELAX').catch(() => []) : [];
    clearInterval(timerTick);
    bar.hidden = !timers.length;
    if (timers.length) {
      // The active account's timer if it has one, else the one that ends first. The toolbar icon follows the same rule.
      const main = timers.find((g) => g.pubkey === app.state.activePubkey) || timers[0];
      const others = timers.filter((g) => g !== main);
      if (!others.length) othersOpen = false;
      const held = bar.contains(document.activeElement) && document.activeElement.dataset.act;
      const button = (act, name, label, onclick, title) => h('button.timer-btn.' + act, { 'data-act': act, 'aria-label': label, title: title || label, onclick }, icon(name));
      const more = tn('{{count}} other timer running', '{{count}} other timers running', others.length);
      bar.replaceChildren(...[
        othersOpen ? h('div.timer-list', null, others.map((g) => {
          const row = h('div.timer-row', null, ...timerWho(g), h('span.timer-time'), button('end', 'close', t('End this timer'), () => endTimers([g])));
          row.timer = g;
          return row;
        })) : null,
        h('div.timer-row', null, ...timerWho(main),
          others.length ? h('button.timer-more', { 'data-act': 'more', 'aria-expanded': String(othersOpen), 'aria-label': more, title: more, onclick: () => { othersOpen = !othersOpen; drawBar(); } }, '+' + UI.num(others.length)) : null,
          button('restart', 'refresh', t('Restart auto-sign timer'), async () => { await send('COASTER_RESTART_RELAX', { host: main.host, pubkey: main.pubkey }).catch(UI.fault); drawBar(); }, t('Restart timer')),
          button('end', 'close', t('End auto-sign'), () => endTimers(timers))),
        h('div.timer-row', null, h('span.timer-track', null, h('span.timer-fill')), h('span.timer-time')),
      ].filter(Boolean));
      bar.main = main;
      if (held) (bar.querySelector('[data-act="' + held + '"]') || bar.querySelector('button')).focus();
      tick();
      timerTick = setInterval(tick, 1000);
    }
    // Pages and toasts end where the bar begins.
    document.documentElement.style.setProperty('--foot', (timers.length ? bar.lastElementChild.getBoundingClientRect().bottom - bar.querySelector(':scope > .timer-row').getBoundingClientRect().top + 18 : 0) + 'px');
  }
  function tick() {
    const left = (g) => g.expiresAt - Date.now();
    if (timers.some((g) => left(g) <= 0)) { clearInterval(timerTick); drawBar(); return; }
    const paint = (row, g) => {
      const time = row.querySelector('.timer-time');
      if (time) time.textContent = clock(left(g));
      const dot = row.querySelector('.timer-dot');
      if (dot) dot.classList.toggle('low', left(g) < 60000);
    };
    const g = bar.main;
    for (const row of bar.querySelectorAll('.timer-row')) paint(row, row.timer || g);
    bar.querySelector('.timer-fill').style.width = Math.max(0, Math.min(100, (left(g) / g.duration) * 100)) + '%';
    const minutes = Math.max(1, Math.ceil(left(g) / 60000));
    if (bar.dataset.said !== minutes + g.host + g.pubkey) {
      bar.dataset.said = minutes + g.host + g.pubkey;
      bar.setAttribute('aria-label', tn('Signing on {{host}} as {{name}} without asking, {{count}} more minute', 'Signing on {{host}} as {{name}} without asking, {{count}} more minutes', minutes, { host: g.host, name: timerName(g) }));
    }
  }
  // The list of other timers is put away by a click anywhere else, as a menu is.
  document.addEventListener('click', (e) => { if (othersOpen && e.target.isConnected && !bar.contains(e.target)) { othersOpen = false; drawBar(); } });

  // ---- things worth saying once ----
  const ALL_SITES = { origins: ['https://*/*'] };
  const sites = (typeof browser !== 'undefined' && browser.permissions) || chrome.permissions;
  for (const ev of [sites.onAdded, sites.onRemoved]) ev.addListener(() => drawNotices());
  async function drawNotices() {
    const slot = document.getElementById('notices');
    if (!slot) return;
    const { coaster_other_signer: other } = await chrome.storage.local.get('coaster_other_signer');
    const out = [];
    // Firefox lets someone say no to every site while installing, or later. Then no page can see
    // Coaster, and it would look broken. Asked for in the click itself, or the browser refuses.
    const access = await sites.contains(ALL_SITES).catch(() => true);
    if (!access) {
      out.push(h('div.bar.notice.asks', null, h('span', null, h('strong', null, t('Coaster can’t see websites yet.')), ' ', t('Grant site access so Nostr apps can use your signer.')),
        h('button.soft', { onclick: () => { sites.request(ALL_SITES).then(drawNotices).catch(() => {}); } }, t('Grant access'))));
    }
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
  let shownHead = null;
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
      const kept = card && head && head.id === shownHead ? card.signer() : null;
      shownHead = head ? head.id : null;
      if (card) { card.destroy(); card = null; }
      overlay.hidden = !head;
      if (head) {
        const slot = h('div.approval-card');
        overlay.replaceChildren(h('div.waiting'), slot);
        card = self.ApprovalCard.draw(slot, { ids: head.groupIds, data: head.data, members: head.members, kept });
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
    if (m.event === 'locked') {
      if (card) recheckLock();
      app.reload();
      // Only when nobody pressed Lock: it explains why the panel changed by itself. An approval
      // asks for the PIN where it is, and may have unlocked again by the time it is gone.
      if (m.auto && overlay.hidden) UI.toast(t('Locked due to inactivity'));
    }
    if (m.event === 'unlocked' && app.state && app.state.locked && overlay.hidden) app.reload();
    if (m.event === 'relaxChanged') drawBar();
    if (m.event === 'relaxStarted') {
      UI.toast(tSec('Signing for {{host}} as {{name}} without asking for 30 minutes.', { host: m.host || '', name: m.name || t('your account') }));
    }
    // A site's payment, which may have gone out without a card. The reason is the wallet's own words.
    if (m.event === 'paymentSettled') {
      if (m.ok) UI.toast(m.sats == null ? tSec('Payment sent') : tSec('Sent {{amount}} sats', { amount: UI.num(m.sats) }));
      else UI.toast(String(m.error || tSec('The payment did not go through.')).slice(0, 200), 'error');
    }
    if (m.event === 'walletChanged') self.PanelWallet.changed(app);
    if (m.event === 'walletNotice' && app.state && !app.state.locked && m.pubkey === app.state.activePubkey) self.PanelWallet.notice(app, m);
  });
  // Showing an npub needs no PIN even when locked, so the worker says which this is.
  async function recheckLock() {
    const { head } = await send('COASTER_GET_PENDING');
    if (head && head.data.needUnlock && card) card.needPin();
  }

  // The tab in front changed, so the line about its site may be wrong.
  const siteChanged = () => {
    if (!app.state || app.state.locked || UI.currentHost === undefined) return;
    const slot = document.querySelector('.view-body > div:first-child');
    if (app.tab === 'accounts' && app.state.accounts.length && slot) app.siteHere(slot);
  };
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    if (offered !== null && tabId !== offered) UI.frontTab().then((tab) => { if (tab.id !== offered) endOffer(); }); // it speaks of the site in front
    siteChanged();
  });
  chrome.tabs.onUpdated.addListener((id, info) => { if (info.url || info.favIconUrl || info.status === 'complete') siteChanged(); });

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
    [app.settings, app.state, app.unsaved] = await Promise.all([send('COASTER_GET_SETTINGS'), send('COASTER_GET_STATE'), send('COASTER_UNSAVED_KEYS'), readNews()]);
    UI.applyMode(app.settings);
    draw();
    UI.toastFromBefore();
    connect();
    // One at a time: a dozen accounts at once would open every relay a dozen times.
    for (const a of app.state.accounts) await app.refreshProfile(a.pubkey);
  }
  start().catch((e) => root.replaceChildren(h('main.setup', null, h('p.error', null, UI.errorText(e)), h('button', { onclick: () => location.reload() }, t('Try again')))));
})();
