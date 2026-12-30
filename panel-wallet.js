// The active account's Lightning wallet: connect, balance, send, receive, history.
// The connection itself stays in the worker; nothing here ever sees it again after it is saved.
(function () {
  'use strict';
  const I18N = self.SidecarI18n;
  const { t, tn, tSec } = I18N;
  const UI = self.CoasterUI;
  const { h, icon, iconButton, send, sheet, form, field, text, secret, num, link, errorText } = UI;
  const PAID_POLL_MS = 3000;
  const SLOW_MS = 60000; // a withdrawal still on its way after this gets a word about it
  const Withdraw = self.SidecarLnurlWithdraw;
  const LARGE_WINDOW_MS = 15000;
  const DOUBLE_CLICK_MS = 600;

  const BACKUP = self.WalletBackup;

  // Last known, per account, so switching back and forth does not flash empty.
  const known = new Map();

  const remember = (pubkey) => { if (!known.has(pubkey)) known.set(pubkey, {}); return known.get(pubkey); };

  // Ask for the balance. The newest question wins, so an answer from before a payment cannot
  // replace the one from after it.
  function readBalance(pubkey, memory) {
    const asked = memory.asked = send('COASTER_WALLET_BALANCE', { pubkey }).then((b) => {
      if (memory.asked === asked) { memory.sats = b.sats; memory.noBalance = false; }
    }, (e) => { if (memory.asked === asked) memory.noBalance = true; throw e; }).finally(() => { memory.askedAt = Date.now(); });
    return asked;
  }
  // A balance too long for its row is shortened, 1.23M in the language's own short form, and never
  // takes a second line. Rounded down, so it never says there is more than there is.
  const shortNum = (n) => new Intl.NumberFormat(I18N.numberLocale(), { notation: 'compact', maximumFractionDigits: 2, roundingMode: 'trunc' }).format(n);
  // The balance as a row has it. The room is known once the row is on the page, and can change.
  function rowBalance() {
    const amount = h('strong');
    const [before, after] = tSec('{{amount}} sats').split('{{amount}}');
    const lead = h('span', null, before), unit = h('span', null, after);
    const words = h('span', null, lead, amount, unit);
    let full = '', short = '';
    const fit = () => {
      amount.textContent = full;
      const cut = !!short && words.scrollWidth > words.clientWidth;
      if (cut) amount.textContent = short;
      amount.title = cut ? before + full + after : '';
    };
    // The words shrink to what they say, so more room shows only in the box around them.
    let box = null;
    const watch = new ResizeObserver(() => { if (!box && words.parentElement) watch.observe(box = words.parentElement); fit(); });
    watch.observe(words);
    // The unit comes with its number: a bar on its way says nothing of sats.
    return { words, amount, set(text, shorter, waiting) { full = text; short = shorter; lead.hidden = unit.hidden = waiting; fit(); } };
  }

  // The balance and the buttons that hide it. onpaint is for anything else that shows amounts.
  function balance(app, memory, onpaint) {
    const amount = h('strong');
    const row = rowBalance();
    let hidden = app.settings.hideBalance === true;
    const eyes = [0, 1].map(() => iconButton('eye', '', async () => {
      hidden = !hidden;
      paint();
      // Now, not when it is saved: another tab opened in between must not show what was just hidden.
      app.settings = { ...app.settings, hideBalance: hidden };
      await send('COASTER_SET_SETTINGS', { settings: { hideBalance: hidden } }).catch(UI.fault);
    }));
    const money = (n) => (hidden ? '•••' : num(n));
    function paint() {
      amount.textContent = memory.sats == null ? (memory.noBalance ? '—' : '…') : money(memory.sats);
      const waiting = memory.sats == null && !memory.noBalance;
      row.set(amount.textContent, hidden || memory.sats == null ? '' : shortNum(memory.sats), waiting);
      for (const el of [amount, row.amount]) el.classList.toggle('wait-bar', waiting);
      const label = hidden ? t('Show balance') : t('Hide balance');
      for (const eye of eyes) {
        eye.title = label;
        eye.setAttribute('aria-label', label);
        eye.replaceChildren(icon(hidden ? 'eyeOff' : 'eye'));
      }
      if (onpaint) onpaint(money);
    }
    return { paint, amount, row: row.words, eyes };
  }

  // On the Accounts tab: one line inside the active account's own row, so there is no doubt whose
  // money it is. Only when it has a wallet. The page is redrawn often
  // (a profile arriving, an account moved), so a balance read in the last minute is not asked for again.
  const FRESH_MS = 60000;
  function line(app) {
    const pubkey = app.state.activePubkey;
    if (!pubkey || app.settings.walletCard === false) return null;
    const box = h('div.wallet-line', { role: 'group', 'aria-label': t('Wallet'), hidden: true });
    const memory = remember(pubkey);
    const note = h('p.note', { role: 'status' });
    const view = balance(app, memory);
    const refresh = async () => {
      if (!memory.meta || !memory.meta.has) return;
      try { await readBalance(pubkey, memory); note.textContent = ''; } catch (_) { note.textContent = t('Couldn’t read the balance.'); }
      view.paint();
    };
    // Whether there is a wallet came with the accounts, so the row is there from the first paint, with
    // a balance still to come. The rest of what is known about the wallet follows.
    let drawn = false;
    const draw = (meta) => {
      box.hidden = !meta.has;
      drawn = !!meta.has;
      if (box.hidden) { box.replaceChildren(); return; }
      if (memory.sats == null && meta.sats != null) memory.sats = meta.sats;
      view.paint();
      box.replaceChildren(
        h('button.balance-amount', { title: t('Open wallet'), onclick: () => app.show('wallet') }, view.row),
        view.eyes[0],
        iconButton('away', t('Send'), () => sendSheet(app, pubkey, refresh), 'go'),
        iconButton('arrive', t('Receive'), () => receiveSheet(app, pubkey, memory.meta || meta, refresh), 'go'),
        note);
    };
    app.onWallet = refresh;
    draw(memory.meta || { has: app.state.hasWallet === true });
    send('COASTER_WALLET_META', { pubkey }).then((meta) => {
      memory.meta = meta;
      if (drawn !== !!meta.has) draw(meta);
      else if (drawn && memory.sats == null && meta.sats != null) { memory.sats = meta.sats; view.paint(); }
      if (Date.now() - (memory.askedAt || 0) > FRESH_MS) { memory.askedAt = Date.now(); refresh(); }
    }).catch(() => {}); // the Wallet tab says what is wrong
    return box;
  }

  // The connection being typed or tried. Drawing the panel again, as when a profile arrives, puts
  // the same form back instead of an empty one.
  let typing = null; // { pubkey, box, conn }
  function tab(app) {
    const pubkey = app.state.activePubkey;
    if (typing) {
      const { box, conn } = typing;
      if (typing.pubkey === pubkey && (conn.value || box.querySelector('[aria-busy]'))) return box;
      conn.value = ''; // it can spend, so it does not wait in a form nobody can see
      typing = null;
    }
    if (!pubkey) return h('div.empty', null, h('h2', null, t('Add an account first')));
    const box = h('div');
    const fail = (e) => box.replaceChildren(h('p.error', null, errorText(e)));
    let drawn = false;
    const load = async () => {
      const meta = await send('COASTER_WALLET_META', { pubkey });
      // Drawn again while a wallet was being connected or removed: the tab on screen is a newer one.
      if (drawn && !box.isConnected) { if (app.tab === 'wallet') app.redrawTab(); return; }
      drawn = true;
      if (meta.has) box.replaceChildren(...wallet(app, pubkey, meta, load));
      else {
        const conn = secret({ placeholder: 'nostr+walletconnect://…' });
        typing = { pubkey, box, conn };
        box.replaceChildren(...connect(pubkey, meta, load, conn));
      }
    };
    load().catch(fail);
    return box;
  }

  function connect(pubkey, meta, done, conn) {
    const missing = h('p.error', { role: 'alert' }); // under the button: a toast would cover it
    const anyway = h('div');
    const save = async (force) => { await send('COASTER_WALLET_CONNECT', { pubkey, connection: conn.value, force }); conn.value = ''; known.delete(pubkey); await done(); UI.toast(t('Wallet connected')); };
    return [
      h('h2', null, t('Connect a wallet')),
      meta.unreadable ? h('p.caution', null, icon('warn'), h('span', null, tSec('The saved wallet connection can’t be read. Connect it again.'))) : null,
      h('p', null, t('This account gets a wallet of its own. Make a connection in a wallet that supports Nostr Wallet Connect, such as Alby Hub, Zeus, Rizful or Blitz, and paste it here.')),
      form({
        fields: [field(tSec('Wallet connection'), conn, tSec('It can spend from your wallet, so set a limit on it there.'))],
        submit: t('Connect'),
        action: async () => {
          anyway.replaceChildren();
          try { await save(false); } catch (e) {
            if (e.key !== 'no-answer' && e.key !== 'no-relay') return errorText(e);
            anyway.replaceChildren(UI.stack(h('button', { onclick: () => save(true).catch(UI.fault) }, t('Save it anyway'))));
            return errorText(e);
          }
        },
      }),
      anyway,
      h('h2.group', null, t('Already backed up?')),
      h('p.note', null, t('Bring back a wallet this account saved to its relays, in Coaster or in Sidecar.')),
      h('div.buttons', null, UI.act(t('Restore from Nostr'), async () => {
        missing.textContent = '';
        try { await BACKUP.restore(pubkey); } catch (e) { missing.textContent = errorText(e); return; }
        known.delete(pubkey);
        await done();
        UI.toast(t('Wallet restored'));
      })),
      missing,
      h('h2.group', null, t('New to Lightning?')),
      h('p.note', null, t('Set up a hosted wallet with Rizful in about a minute.')),
      UI.stack(h('button', { onclick: () => rizfulSheet(pubkey, done) }, t('Quick start with Rizful')), h('button', { onclick: () => UI.openList('wallets') }, t('Find a wallet'))),
    ].filter(Boolean);
  }

  // Two trips to Rizful, in order, then the code. Someone with an account skips the first.
  function rizfulSheet(pubkey, done) {
    const code = text({ placeholder: t('Paste your one-time code') });
    const visit = (label, path) => h('button', { onclick: () => chrome.tabs.create({ url: 'https://rizful.com' + path }) }, label);
    const [before, after] = tSec('Run by {{company}}. They hold the funds, not Coaster. You can switch to a self-custodial wallet later.').split('{{company}}');
    sheet(t('Start with Rizful'), ({ close }) => [
      h('p', null, t('A hosted Lightning wallet, ready in about a minute.'), ' ', t('You need an email address to sign up.')),
      UI.stack(visit(t('Create a Rizful account'), '/create-account'), visit(t('Get your one-time code'), '/nostr_onboarding_auth_token/get_token')),
      form({
        fields: [field(t('One-time code'), code)],
        submit: t('Connect wallet'),
        action: async () => {
          if (!code.value.trim()) return t('Paste the code from Rizful.');
          await send('COASTER_WALLET_RIZFUL', { pubkey, code: code.value });
          known.delete(pubkey);
          close();
          await done();
          UI.toast(t('Wallet connected'));
        },
      }),
      h('p.note.foot', null, before, h('a', { href: 'https://megalithic.me/', target: '_blank', rel: 'noreferrer' }, 'Megalith'), after),
    ], { card: t('Cancel') });
  }

  // The wallet on screen asks again every minute, for wallets that never say when money moves.
  // Not one that wakes a phone for every question (meta.wakes): Refresh is there for those.
  const POLL_MS = 60000;
  let watching = null; // { list, memory, poll }
  const inView = () => watching && watching.list.isConnected && document.visibilityState === 'visible';
  setInterval(() => { if (inView()) watching.poll(); }, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (inView() && Date.now() - (watching.memory.askedAt || 0) > POLL_MS) watching.poll(); });

  // Where to be paid, as in Sidecar: a press copies it, and the button beside it shows its code below.
  function addressLine(address) {
    const words = h('span', { dir: 'ltr' }, address);
    const sign = h('span.sign', null, icon('zap'));
    let timer = null;
    const press = h('button.address-copy', { title: t('Copy address'), onclick: async () => {
      try { await UI.copy(address); } catch (_) { UI.toast(t('Couldn’t copy'), 'error'); return; }
      words.textContent = t('Copied');
      sign.replaceChildren(icon('check'));
      UI.say(t('Copied'));
      clearTimeout(timer);
      timer = setTimeout(() => { words.textContent = address; sign.replaceChildren(icon('zap')); }, 1500);
    } }, sign, words);
    const code = h('div.address-code', { hidden: true });
    const turn = iconButton('qr', t('Show QR code'), () => {
      if (!code.firstChild) code.append(UI.qr('lightning:' + address, t('QR code of your Lightning address'), 'logo'));
      code.hidden = !code.hidden;
      turn.setAttribute('aria-expanded', String(!code.hidden));
    });
    turn.setAttribute('aria-expanded', 'false');
    return [h('h2.group', null, t('Lightning address')), h('div.address-line', null, press, turn), code];
  }

  function wallet(app, pubkey, meta, reload) {
    const note = h('p.note', { role: 'status' });
    const list = h('div.history');
    const memory = remember(pubkey);
    if (memory.sats == null && meta.sats != null) memory.sats = meta.sats;
    const saved = link(t('Manage wallet'), () => manageSheet(app, pubkey, meta, memory, showSaved, reload), ' ');
    const showSaved = () => {
      const detail = saved.querySelector('.row-link-detail');
      detail.textContent = backupWords(memory.backup);
      detail.classList.toggle('due', !!memory.backup && /^(none|stale)$/.test(memory.backup.state));
    };
    showSaved();
    if (!memory.backup) BACKUP.check(pubkey).then((b) => { if (!memory.backup) memory.backup = b; showSaved(); });
    // The Accounts tab's row again, once the page has scrolled past the big balance. A press on the
    // balance goes back up to it.
    const toTop = () => document.getElementById('view').scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    const view = balance(app, memory, (money) => {
      view.amount.classList.toggle('long', view.amount.textContent.length > 10);
      if (memory.history) history(app, list, memory, money);
    });
    const big = h('div.balance', null, view.eyes[0], h('span.note', null, t('Balance')), iconButton('refresh', t('Refresh'), () => refresh()), view.amount, h('span.note', null, tSec('{{amount}} sats').replace('{{amount}}', '').trim()));
    view.row.setAttribute('aria-hidden', 'true'); // the big one says it
    const pinned = h('div.pinned', null, h('div.pinned-balance', { onclick: (e) => { if (!e.target.closest('button')) toTop(); } },
      view.row,
      view.eyes[1],
      iconButton('away', t('Send'), () => sendSheet(app, pubkey, refresh), 'go'),
      iconButton('arrive', t('Receive'), () => receiveSheet(app, pubkey, meta, refresh), 'go')));
    new IntersectionObserver(([e]) => pinned.classList.toggle('shown', !e.isIntersecting && e.rootBounds !== null && e.boundingClientRect.bottom <= e.rootBounds.top + 1), { root: document.getElementById('view') }).observe(big);
    const refresh = async () => {
      const [b, tx] = await Promise.allSettled([readBalance(pubkey, memory), send('COASTER_WALLET_HISTORY', { pubkey })]);
      if (tx.status === 'fulfilled') memory.history = tx.value;
      const words = b.status !== 'rejected' ? '' : tx.status === 'rejected' ? t('The wallet did not answer.') : t('The wallet did not share a balance.');
      if (note.textContent !== words) note.textContent = words;
      view.paint();
    };
    // One small question a minute, and the list only when the answer changed or never comes.
    const poll = async () => {
      const before = memory.sats;
      const ok = await readBalance(pubkey, memory).then(() => true, () => false);
      if (!ok || memory.sats !== before) await refresh();
    };
    app.onWallet = refresh;
    watching = meta.wakes ? null : { list, memory, poll };
    view.paint();
    refresh();
    return [
      pinned,
      big,
      note,
      h('div.buttons.moves', null, h('button.primary', { onclick: () => sendSheet(app, pubkey, refresh) }, icon('away'), t('Send')), h('button', { onclick: () => receiveSheet(app, pubkey, meta, refresh) }, icon('arrive'), t('Receive'))),
      ...(meta.lud16 ? addressLine(meta.lud16) : []),
      list,
      h('div.wallet-rows', null, saved),
      h('p.note.disclaimer', null, h('strong', null, t('IMPORTANT:')), ' ', t('Coaster never holds user funds. You manage your own wallet and are responsible for securing it properly.')),
    ];
  }

  // Money moved, whoever moved it: what is on screen reads the wallet again, and what is not does
  // so when it is next opened.
  function changed(app) {
    for (const memory of known.values()) memory.askedAt = 0;
    if (app.onWallet) app.onWallet();
  }
  // The active account's wallet said so itself.
  let expecting = null; // the invoice on the Receive screen: () => Promise<was it that one?>
  async function notice(app, { received, sats }) {
    changed(app);
    if (!received || (expecting && await expecting())) return;
    UI.toast(app.settings.hideBalance === true || !sats ? t('Payment received') : tSec('Received {{amount}} sats', { amount: num(sats) }));
  }

  // ---- the payments ----
  // "Zap from Alice": the name of one of these accounts or from the sender's profile, or a short
  // npub until one is found.
  function zapWords(app, x) {
    const pk = x.zap.pubkey;
    if (!pk) return [t('Zap')];
    const mine = app.state.accounts.find((a) => a.pubkey === pk);
    const [before, after] = (x.incoming ? t('Zap from {{name}}') : t('Zap to {{name}}')).split('{{name}}');
    return [before, h('bdi', { className: 'name' }, mine ? UI.nameOf(mine) : self.CoasterProfiles.nameFor(pk) || UI.shortNpub({ pubkey: pk })), after];
  }
  // Their picture in place of the arrow, which moves to a badge, as in Sidecar. The arrow stays until
  // the picture has loaded, and for good if there is none.
  function face(app, way, pubkey) {
    if (!pubkey || app.settings.zapPictures === false) return;
    const mine = app.state.accounts.find((a) => a.pubkey === pubkey);
    const url = mine ? mine.picture : self.CoasterProfiles.pictureFor(pubkey);
    if (!/^https:\/\//i.test(url || '') || way.dataset.face === url) return;
    way.dataset.face = url;
    const img = h('img', { alt: '', referrerPolicy: 'no-referrer', decoding: 'sync' });
    const show = () => {
      if (way.dataset.face !== url || way.contains(img)) return;
      const arrow = way.querySelector('.icon');
      way.classList.add('face');
      way.replaceChildren(img, h('span.way-badge', null, arrow));
    };
    img.onload = show;
    img.src = url;
    if (img.complete && img.naturalWidth) show();
  }
  const rowKey = (x) => [x.incoming, x.hash || x.at + ':' + x.sats].join();

  // Drawn again only when something in it changed, keeping open rows open and focus where it was.
  function history(app, list, memory, money) {
    const txs = memory.history;
    const now = JSON.stringify([txs, money(1)]);
    if (list.dataset.drawn === now) return;
    list.dataset.drawn = now;
    if (!txs.length) { list.replaceChildren(h('p.note', null, t('No transactions yet.'))); return; }
    const opened = memory.opened || (memory.opened = new Set());
    const focused = list.contains(document.activeElement) ? document.activeElement.closest('li').dataset.key : null;
    const rows = txs.map((x) => txRow(app, x, money, opened));
    list.replaceChildren(h('h2.group', null, t('Recent transactions')), h('ul.list', null, rows.map((r) => r.li)));
    rows.forEach((r) => { if (opened.has(r.li.dataset.key)) r.open(); if (r.li.dataset.key === focused) r.head.focus(); });
    const strangers = txs.filter((x) => x.zap && x.zap.pubkey && !app.state.accounts.some((a) => a.pubkey === x.zap.pubkey)).map((x) => x.zap.pubkey);
    self.CoasterProfiles.names(strangers, (pk) => {
      for (const el of document.querySelectorAll('.tx [data-party="' + pk + '"]')) {
        const name = el.querySelector('bdi');
        name.textContent = self.CoasterProfiles.nameFor(pk) || name.textContent;
        face(app, el.closest('.tx').querySelector('.way'), pk);
      }
    }).catch(() => {});
  }
  function txRow(app, x, money, opened) {
    const title = h('span.who-name', { dir: 'auto' }, ...(x.zap ? [h('span.zap-words', null, zapWords(app, x))] : [x.memo || (x.incoming ? t('Received') : t('Sent'))]));
    if (x.zap) title.dataset.party = x.zap.pubkey;
    // As in Sidecar: a zap that came with a message says so beside the name, and hovering reads it.
    if (x.zap && x.memo.trim()) {
      title.classList.add('has-message');
      title.append(h('span.message-mark', { role: 'img', title: x.memo, 'aria-label': t('Message: {{message}}', { message: x.memo }) }, icon('message')));
    }
    const way = h('span.way.' + (x.incoming ? 'in' : 'out'), null, icon(x.incoming ? 'down' : 'up'));
    if (x.zap) face(app, way, x.zap.pubkey);
    let details = null;
    const head = h('button.item-main', { 'aria-expanded': 'false', onclick: () => (details ? shut() : open()) },
      way,
      h('span.who', null, title, h('span.who-sub', null, x.at ? self.PanelSites.when(x.at * 1000) : '')),
      h('span.tx-amount' + (x.incoming ? '.in' : ''), { dir: 'ltr' }, (x.incoming ? '+' : '−') + money(x.sats)), icon('chevron'));
    const li = h('li.item.tx', null, head);
    li.dataset.key = rowKey(x);
    const open = () => {
      const line = (key, ...value) => h('div.row', null, h('span.row-key', null, key), h('span.row-val', { dir: 'auto' }, ...value));
      const code = (key, value, label, head = 12) => (value ? line(key, h('span.npub-row', null, h('span.mono', { dir: 'ltr' }, UI.short(value, head, 20 - head)), UI.copyIcon(value, label))) : null);
      const zap = x.zap || {};
      const cut = title.scrollWidth > title.clientWidth || x.memo.includes('\n');
      const fee = x.feeMsat == null ? '' : money(1) === num(1) ? I18N.fmtNum(x.feeMsat / 1000, { maximumFractionDigits: 3 }) : money(1);
      details = h('div.tx-details', null, ...[
        x.memo && (x.zap || cut) ? line(t('Message'), h('span.tx-message', null, x.memo)) : null,
        zap.note ? code(t('Zapped note'), self.NostrTools.nip19.neventEncode({ id: zap.note, relays: zap.relay ? [zap.relay] : [] }), t('Copy note ID')) : null,
        x.at ? line(t('Date'), I18N.fmtDate(x.at * 1000, { dateStyle: 'medium', timeStyle: 'short' })) : null,
        fee ? line(t('Fee'), tSec('{{amount}} sats', { amount: fee })) : null,
        zap.pubkey ? code(x.incoming ? t('From') : t('To'), self.NostrTools.nip19.npubEncode(zap.pubkey), t('Copy npub')) : null,
        code(t('Payment hash'), x.hash, t('Copy payment hash')),
        code(t('Preimage'), x.preimage, t('Copy preimage')),
        code(t('Invoice'), x.invoice, t('Copy invoice'), 4), // the amount comes right after, and it may be hidden
      ].filter(Boolean));
      li.append(details);
      head.setAttribute('aria-expanded', 'true');
      opened.add(li.dataset.key);
    };
    const shut = () => { details.remove(); details = null; head.setAttribute('aria-expanded', 'false'); opened.delete(li.dataset.key); };
    return { li, head, open };
  }

  // ---- the copy on relays ----
  const backupWords = (b) => (!b ? t('Checking…') : { current: t('Backed up'), none: t('Not backed up'), stale: t('Not backed up') }[b.state] || t('Couldn’t check'));

  // The wallet's own page: its backup, taking it elsewhere, and letting it go.
  function manageSheet(app, pubkey, meta, memory, changed, reload) {
    sheet(t('Manage wallet'), ({ redraw, close }) => {
      const b = memory.backup;
      const set = (next) => { memory.backup = next; changed(); redraw(); };
      const look = async () => set(await BACKUP.check(pubkey));
      if (!b) look();
      const save = async () => {
        // Asked again now: another device may have saved a different wallet since the first look.
        if (!risky) {
          const now = await BACKUP.check(pubkey);
          if (now.state === 'stale' || now.state === 'unknown') { set(now); return; }
        }
        await BACKUP.save(pubkey); set({ state: 'current' }); UI.toast(t('Wallet backed up')); };
      const restore = async () => { await BACKUP.restore(pubkey); known.delete(pubkey); close(); await reload(); UI.toast(t('Wallet restored')); };
      const remove = async () => {
        const left = await BACKUP.remove(pubkey);
        if (left) { UI.toast(tn('{{count}} relay still holds the backup.', '{{count}} relays still hold the backup.', left), 'error'); return; }
        set({ state: 'none' });
        UI.toast(t('Backup deleted'));
      };
      const state = b ? b.state : '';
      const risky = state === 'stale' || state === 'unknown';
      const line = { current: t('This wallet is backed up.'), none: t('This wallet is not backed up.'), stale: t('This wallet is not backed up. Your relays hold a different one.'), unknown: t('Couldn’t check what your relays hold.') }[state] || t('Checking your relays…');
      return [
        h('p.backup-state', { role: 'status' }, !b ? h('span.spinner') : state === 'current' ? null : icon('warn'), h('span', null, line)),
        h('p.note', null, tSec('The connection is encrypted with this account’s key and kept on its relays. Coaster and Sidecar can both restore it.')),
        b ? UI.stack(...[
          UI.act(t('Back up'), () => (risky ? sure(t('Replace the backup?'), state === 'stale'
            ? t('Your relays hold a different wallet. Backing up replaces it. Restore it first if you still need it.')
            : t('Coaster couldn’t check what your relays hold. Backing up replaces it.'), t('Replace backup'), save) : save()), state === 'current' ? '' : 'primary'),
          risky ? UI.act(t('Restore'), () => sure(t('Replace this wallet?'), tSec('The wallet connected now is replaced by the one in the backup.'), t('Replace wallet'), restore)) : null,
          state === 'unknown' ? h('button', { onclick: () => { set(null); } }, t('Check again')) : null,
          state !== 'none' ? h('button', { onclick: () => sure(t('Delete the backup?'), t('The connected wallet stays. Some relays may keep a copy.'), t('Delete backup'), remove) }, t('Delete backup')) : null,
        ].filter(Boolean)) : null,
        h('div.rows.block', null, link(tSec('Export wallet connection'), () => exportSheet(pubkey)), link(t('Disconnect wallet'), () => disconnect(pubkey, meta, reload))),
      ].filter(Boolean);
    }, { card: t('Close') });
  }
  // One question, asked before something is replaced or deleted.
  function sure(title, words, label, action) {
    sheet(title, ({ close }) => [h('p', null, words), form({ fields: [], submit: label, danger: true, cancel: close, action: async () => { await action(); close(); } })], { card: t('Cancel') });
  }

  // The connection itself, to use the same wallet in another app.
  function exportSheet(pubkey) {
    sheet(tSec('Export wallet connection'), ({ body, close, redraw }) => {
      const pin = UI.secret({ 'data-first': '' });
      return form({
        fields: [field(tSec('PIN or passphrase'), pin)], submit: tSec('Reveal'), cancel: close,
        action: async () => {
          const { connection } = await send('COASTER_REVEAL_WALLET', { pubkey, pin: pin.value });
          pin.value = '';
          body.replaceChildren(h('p.note', null, tSec('This string can spend from your wallet up to its limits. Store it safely and never share it.')),
            UI.reveal(connection, { label: tSec('Wallet connection'), secretName: tSec('Wallet connection'), copyLabel: tSec('Copy'), hint: tSec('Scan in an NWC-compatible app to connect the same wallet.'), expired: redraw }));
          body.querySelector('button').focus();
        },
      });
    }, { card: t('Close') });
  }

  function disconnect(pubkey, meta, reload) {
    sheet(t('Disconnect wallet'), ({ close }) => [
      meta.relay ? h('p', null, tSec('Connected through {{relay}}', { relay: meta.relay })) : null,
      h('p', null, tSec('Coaster forgets the connection. To end it for good, delete it in your wallet too.')),
      form({ fields: [], submit: t('Disconnect'), danger: true, cancel: close, action: async () => { await send('COASTER_WALLET_DISCONNECT', { pubkey }); known.delete(pubkey); UI.closeSheets(); await reload(); UI.toast(tSec('Wallet disconnected')); } }),
    ].filter(Boolean), { card: t('Cancel') });
  }

  // ---- sending ----
  // One step, as in Sidecar: paste, see what it asks for, and press the button that names the amount.
  // The parts and their order are the same in both apps: change both together.
  const READ_MS = 200;
  // Coarse on purpose, since it is read once.
  function timeLeft(seconds) {
    if (seconds < 60) return tSec('under a minute');
    if (seconds < 3570) return tSec('{{count}} min', { count: Math.round(seconds / 60) }); // never “60 min”
    if (seconds < 48 * 3600) return tSec('{{count}} h', { count: Math.round(seconds / 3600) });
    return tn('{{count}} day', '{{count}} days', Math.round(seconds / 86400));
  }
  function sendSheet(app, pubkey, refresh) {
    sheet(t('Send'), ({ close, turn }) => {
      const to = text({ 'data-first': '', placeholder: 'name@example.com' });
      const amount = UI.amountInput();
      const comment = text({ maxLength: 200 });
      const forAddress = h('div', { hidden: true }, field(t('Amount in sats'), amount), field(t('Comment (optional)'), comment));
      const asks = h('div.asks', { role: 'status' }); // what a pasted invoice says
      // What there is to send, unless it is hidden or the wallet does not say.
      const memory = remember(pubkey);
      const have = h('p.note.have', { role: 'status' });
      const [before, after] = tSec('Balance: {{amount}} sats').split('{{amount}}');
      const say = () => { have.replaceChildren(...(memory.sats == null || app.settings.hideBalance === true ? [] : [before, h('strong', null, num(memory.sats)), after])); };
      say();
      if (memory.asked) memory.asked.then(say, () => {});

      const toAddress = () => /@/.test(to.value);
      const now = () => [to.value.trim(), ...(toAddress() ? [amount.value, comment.value] : [])].join('\n');
      // What the form comes to, and for which words in it. Kept, so that trying again sends the same
      // invoice and can never pay twice.
      let read = null;
      let armed = null; // a large amount takes a second press, a moment later: { sats, at, timer }
      const disarm = () => { if (armed) clearTimeout(armed.timer); armed = null; };
      const due = () => (toAddress() ? Math.floor(Number(amount.value)) || 0 : read && read.at === now() ? read.sats : 0);
      const paint = () => {
        const n = due();
        const ask = n >= app.settings.largeSendSats && !(armed && armed.sats === n);
        pay.textContent = ask ? tSec('Confirm amount above') : n > 0 ? tSec('Pay {{amount}} sats', { amount: num(n) }) : tSec('Pay');
      };
      const look = async () => {
        const at = now();
        if (read && read.at === at) return read;
        const r = { at, ...await send('COASTER_WALLET_REVIEW', { to: to.value, amount: amount.value, comment: comment.value }) };
        if (now() !== at) return null; // changed meanwhile
        read = r;
        if (!r.address) {
          const [front, back] = tSec('{{amount}} sats').split('{{amount}}');
          asks.replaceChildren(h('div.amount', null, front, h('strong', null, num(r.sats)), back),
            ...(r.expiresAt ? [h('p.note', null, tSec('Expires in {{time}}', { time: timeLeft(r.expiresAt - Date.now() / 1000) }))] : []),
            ...(r.memo ? [h('p.note.memo', { dir: 'auto' }, r.memo)] : []));
        }
        paint();
        return r;
      };
      let soon = null;
      const changed = () => {
        clearTimeout(soon);
        disarm();
        problem.textContent = '';
        forAddress.hidden = !toAddress();
        if (!read || read.at !== now()) asks.replaceChildren();
        paint();
        // An invoice says it all itself. An address is asked for one only when paying.
        if (/^\s*(lightning:)?ln(bc|tb)[0-9]/i.test(to.value)) soon = setTimeout(() => look().catch((e) => { if (to.isConnected) problem.textContent = UI.errorText(e); }), READ_MS);
      };

      const f = form({
        fields: [field(t('Lightning address or invoice'), to), asks, forAddress],
        submit: tSec('Pay'),
        action: async () => {
          clearTimeout(soon);
          // A withdraw link is money coming in, so it goes to Receive, as in Sidecar.
          if (Withdraw.looksLikeLink(to.value)) {
            const link = to.value.trim();
            close();
            receiveSheet(app, pubkey, memory.meta || {}, refresh, link);
            return;
          }
          const n = due();
          // Pressed before the invoice was read: nothing is paid that the button did not name.
          if (!toAddress() && !n) { await look(); return; }
          if (n >= app.settings.largeSendSats) {
            if (!armed || armed.sats !== n) {
              disarm();
              armed = { sats: n, at: Date.now(), timer: setTimeout(() => { armed = null; if (f.isConnected) paint(); }, LARGE_WINDOW_MS) };
              paint();
              return;
            }
            if (Date.now() - armed.at < DOUBLE_CLICK_MS) return; // two presses, not one double-click
          }
          const r = await look();
          if (!r || r.sats !== n) { paint(); return; }
          disarm();
          const paid = tSec('Paid {{amount}} sats', { amount: num(r.sats) });
          // Closing this does not stop a payment on its way, so the end of it is said wherever they are.
          try { await send('COASTER_WALLET_PAY', { pubkey, invoice: r.invoice }); } catch (e) {
            if (e.key === 'expired') read = null;
            if (!f.isConnected) { UI.fault(e); return; }
            paint();
            throw e;
          }
          refresh();
          if (!f.isConnected) { UI.toast(paid); if (effects(app)) lightUp(); return; }
          turn(effects(app) ? glow() : null, h('div.person.received', null, icon('check'), h('h2', { tabIndex: -1 }, paid)),
            h('div.buttons', null, h('button.primary', { onclick: close, 'data-done': '' }, t('Done'))));
          UI.say(paid);
        },
      });
      const pay = f.querySelector('.primary');
      const problem = f.querySelector('.error');
      for (const e of [to, amount, comment]) e.addEventListener('input', changed);
      return [have, f];
    }, { card: t('Cancel') });
  }

  // ---- receiving ----
  const BACK_MS = 4500;
  // Candlelight out of focus, wherever Sidecar has its lightning bolt: a few soft rounds of light,
  // drifting up behind the words. Zap effects in Settings turns it off, and Blackout has none.
  // lightUp is the same across the whole panel, for a payment that ends after its sheet was closed.
  function lightUp() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.querySelector('.glow')) return;
    const over = glow();
    over.classList.add('over');
    document.body.append(over);
    setTimeout(() => over.remove(), BACK_MS);
  }
  const effects = (app) => app.settings.zapEffects !== false && app.settings.appearance !== 'blackout';
  function glow() {
    const between = (a, b) => a + Math.random() * (b - a);
    return h('div.glow', { 'aria-hidden': 'true' }, Array.from({ length: 16 }, (_, i) => {
      const light = h('i');
      const set = { left: ((i * 37) % 100) + between(-6, 6) + '%', top: between(25, 95) + '%', '--size': between(28, 120) + 'px', '--rise': -between(60, 220) + 'px', '--bright': between(.35, .9), 'animation-delay': between(0, 900) + 'ms', 'animation-duration': between(2600, 3600) + 'ms' };
      for (const [k, v] of Object.entries(set)) light.style.setProperty(k, v);
      return light;
    }));
  }
  const PRESETS = [100, 1000, 5000, 10000]; // Sidecar's
  // `link` is a withdraw link pasted into Send, opened straight away.
  function receiveSheet(app, pubkey, meta, refresh, link) {
    const memory = remember(pubkey);
    let timer = null;
    let slow = null;
    let over = false;
    sheet(t('Receive'), ({ close, turn }) => {
      const received = (sats) => {
        const words = tSec('Received {{amount}} sats', { amount: num(sats) });
        const done = h('button.primary', { onclick: close, 'data-done': '' }, t('Done'));
        turn(effects(app) ? glow() : null, h('div.person.received', null, icon('check'), h('h2', null, words)), h('div.buttons', null, done));
        done.focus();
        UI.say(words);
        timer = setTimeout(close, BACK_MS); // it is in the list there
        refresh();
      };
      // Asks until it is paid or this is closed.
      const waitFor = (invoice, sats) => {
        let paid = false;
        const check = async () => {
          const yes = await send('COASTER_WALLET_PAID', { pubkey, invoice }).catch(() => false);
          if (over || paid || !yes) return paid || !!yes;
          paid = true;
          clearTimeout(timer);
          received(sats);
          return true;
        };
        const poll = async () => { if (!(await check()) && !over) timer = setTimeout(poll, PAID_POLL_MS); };
        expecting = check;
        poll();
      };
      const amount = UI.amountInput({ 'data-first': '' });
      const memo = text({ maxLength: 200 });
      const presets = PRESETS.map((n) => h('button', { onclick: () => { amount.value = n; mark(); }, 'aria-label': t('{{amount}} sats', { amount: num(n) }) }, n >= 1000 ? num(n / 1000) + 'K' : num(n)));
      const mark = () => presets.forEach((b, i) => b.setAttribute('aria-pressed', String(Number(amount.value) === PRESETS[i])));
      amount.addEventListener('input', mark);
      mark();
      // As in Sidecar: an invoice first, and the address, when the wallet has one, a tab away.
      const address = meta.lud16 ? h('div.address', { hidden: true },
        UI.qr('lightning:' + meta.lud16, t('QR code of your Lightning address'), 'logo'),
        h('div.npub-row', null, h('span', null, meta.lud16), UI.copyIcon(meta.lud16, t('Copy address')))) : null;
      const make = form({
        fields: [field(t('Amount in sats'), amount), h('div.presets', null, presets), field(t('Note (optional)'), memo)],
        submit: t('Create invoice'),
        action: async () => {
          if (!(Math.floor(Number(amount.value)) >= 1)) return t('Enter an amount in sats.');
          const { invoice, sats } = await send('COASTER_WALLET_RECEIVE', { pubkey, sats: amount.value, memo: memo.value });
          if (over) return;
          const status = h('p.note', { role: 'status' }, t('Waiting for payment…'));
          const [before, after] = tSec('{{amount}} sats').split('{{amount}}');
          turn(h('div.amount', null, before, h('strong', null, num(sats)), after),
            UI.qr(invoice.toUpperCase(), t('QR code of this invoice')), status,
            h('div.invoice-text.mono', { dir: 'ltr' }, invoice),
            h('div.buttons', null, UI.copyButton(invoice, t('Copy invoice')), h('button.primary', { onclick: close, 'data-done': '' }, t('Done'))));
          waitFor(invoice, sats);
        },
      });
      // A withdraw link: read it, show who pays and how much, then ask them to. What the service
      // wrote is only ever shown as text.
      const pasted = text({ value: link || '', placeholder: 'lnurl1…', dir: 'ltr' });
      const read = form({
        fields: [field(tSec('Withdraw link'), pasted, tSec('Paste a withdraw link or an LNURLcash note to cash it into your wallet.'))],
        submit: t('Continue'),
        action: async () => {
          const req = await send('COASTER_WITHDRAW_READ', { link: pasted.value });
          if (!over) offer(req);
        },
      });
      const offer = (req) => {
        const range = Withdraw.amountRange(req);
        const least = num(range.minSats);
        const most = num(range.maxSats);
        const some = UI.amountInput({ 'data-first': '' });
        if (!range.fixed) some.value = range.maxSats; // all of it is the usual wish
        const msat = () => Withdraw.msatFor(req, Number(some.value));
        let previous = null;
        const f = form({
          fields: range.fixed ? [] : [field(t('Amount in sats'), some, tSec('{{min}} to {{max}} sats', { min: least, max: most }))],
          submit: tSec('Withdraw'),
          action: async () => {
            const amountMsat = msat();
            if (amountMsat == null) return tSec('{{min}} to {{max}} sats', { min: least, max: most });
            const r = await send('COASTER_WITHDRAW_CLAIM', { pubkey, req, amountMsat, previous });
            previous = r.attempt;
            if (over) return;
            if (r.failed) return UI.errorText({ key: r.failed, params: r.params });
            if (r.state === 'settled') { received(previous.amountMsat / 1000); return; }
            const status = h('p.note', { role: 'status' }, tSec('Waiting for {{domain}} to pay…', { domain: req.domain }));
            turn(sum(amountMsat), status, h('div.buttons', null, h('button.primary', { onclick: close, 'data-done': '' }, t('Done'))));
            slow = setTimeout(() => { status.textContent = tSec('Still waiting for {{domain}}. The payment may yet arrive, so check your wallet before trying again.', { domain: req.domain }); }, SLOW_MS);
            waitFor(previous.invoice, amountMsat / 1000);
          },
        });
        const go = f.querySelector('.primary');
        const paint = () => { const n = msat(); go.textContent = n ? tn('Withdraw {{count}} sat', 'Withdraw {{count}} sats', n / 1000) : tSec('Withdraw'); };
        some.addEventListener('input', paint);
        paint();
        turn(range.fixed ? sum(range.fixedMsat) : null, h('p.payer', null, h('bdi', null, req.domain)), req.description ? h('p.note', { dir: 'auto' }, req.description) : null, f);
        (range.fixed ? go : some).focus();
      };
      const sum = (msats) => { const [before, after] = tSec('{{amount}} sats').split('{{amount}}'); return h('div.amount', null, before, h('strong', null, num(msats / 1000)), after); };

      const panes = { invoice: make, address, withdraw: read };
      let at = link ? 'withdraw' : 'invoice';
      const show = (v) => { at = v; for (const k in panes) if (panes[k]) panes[k].hidden = k !== v; };
      show(at);
      const tabs = UI.choice(t('Receive'), [['invoice', t('Invoice')], address && ['address', t('Address')], ['withdraw', tSec('Withdraw')]].filter(Boolean), at, show);
      // Not offered by a wallet that says it makes no invoices.
      const offered = () => {
        if (memory.canReceive !== false || at === 'withdraw') return;
        tabs.lastChild.remove();
        tabs.hidden = !address;
      };
      offered();
      if (memory.canReceive == null) send('COASTER_WALLET_CAN_RECEIVE', { pubkey }).then((yes) => { memory.canReceive = yes; offered(); }).catch(() => {});
      if (link) setTimeout(() => { if (!over) read.requestSubmit(); });
      return [tabs, make, address, read];
    }, { onClose: () => { over = true; expecting = null; clearTimeout(timer); clearTimeout(slow); }, card: t('Close') });
  }

  self.PanelWallet = { tab, line, changed, notice, lightUp };
})();
