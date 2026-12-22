// The active account's Lightning wallet: connect, balance, send, receive, history.
// The connection itself stays in the worker; nothing here ever sees it again after it is saved.
(function () {
  'use strict';
  const { t, tn, tSec } = self.SidecarI18n;
  const UI = self.CoasterUI;
  const { h, icon, iconButton, send, sheet, form, field, text, secret, num, link, errorText } = UI;
  const PAID_POLL_MS = 3000;
  const LARGE_WINDOW_MS = 15000;

  const BACKUP = self.WalletBackup;

  // Last known, per account, so switching back and forth does not flash empty.
  const known = new Map();

  function tab(app) {
    const pubkey = app.state.activePubkey;
    if (!pubkey) return h('div.empty', null, h('h2', null, t('Add an account first')));
    const box = h('div');
    const fail = (e) => box.replaceChildren(h('p.error', null, errorText(e)));
    const load = async () => {
      const meta = await send('COASTER_WALLET_META', { pubkey });
      box.replaceChildren(...(meta.has ? wallet(app, pubkey, meta, load) : connect(pubkey, meta, load)));
    };
    load().catch(fail);
    return box;
  }

  function connect(pubkey, meta, done) {
    const conn = secret({ placeholder: 'nostr+walletconnect://…' });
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
            if (e.key !== 'no-answer') return errorText(e);
            anyway.replaceChildren(h('button.link', { onclick: () => save(true).catch(UI.fault) }, t('Save it anyway')));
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
      UI.stack(h('button', { onclick: () => rizfulSheet(pubkey, done) }, t('Quick start with Rizful')), h('button', { onclick: () => UI.openList('wallets') }, t('Find another wallet'))),
    ].filter(Boolean);
  }

  // Two trips to Rizful, in order, then the code. Someone with an account skips the first.
  function rizfulSheet(pubkey, done) {
    const code = text({ placeholder: t('Paste your one-time code') });
    const visit = (label, path) => h('button', { onclick: () => chrome.tabs.create({ url: 'https://rizful.com' + path }) }, label);
    const [before, after] = tSec('Run by {{company}}. They hold the funds, not Coaster. You can switch to a self-custodial wallet later.').split('{{company}}');
    sheet(t('Start with Rizful'), ({ close }) => [
      h('p', null, t('A hosted Lightning wallet, ready in about a minute.')),
      h('div.buttons.stack', null, visit(t('Create a Rizful account'), '/create-account'), visit(t('Get your one-time code'), '/nostr_onboarding_auth_token/get_token')),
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
    ]);
  }

  function wallet(app, pubkey, meta, reload) {
    const amount = h('strong', null, '…');
    const note = h('p.note', { role: 'status' });
    const list = h('div');
    const memory = known.get(pubkey) || {};
    known.set(pubkey, memory);
    const saved = link(t('Wallet backup'), () => backupSheet(pubkey, memory, showSaved, reload), ' ');
    const showSaved = () => { saved.querySelector('.row-link-detail').textContent = backupWords(memory.backup); };
    showSaved();
    if (!memory.backup) BACKUP.check(pubkey).then((b) => { if (!memory.backup) memory.backup = b; showSaved(); });
    let hidden = app.settings.hideBalance === true;
    const eye = iconButton('eye', '', async () => {
      hidden = !hidden;
      paint();
      app.settings = await send('COASTER_SET_SETTINGS', { settings: { hideBalance: hidden } });
    });
    const money = (n) => (hidden ? '•••' : num(n));
    function paint() {
      amount.textContent = memory.sats == null ? (memory.noBalance ? '—' : '…') : money(memory.sats);
      const label = hidden ? t('Show balance') : t('Hide balance');
      eye.title = label;
      eye.setAttribute('aria-label', label);
      eye.replaceChildren(icon(hidden ? 'eyeOff' : 'eye'));
      if (memory.history) list.replaceChildren(...history(memory.history, money));
    }
    const refresh = async () => {
      note.textContent = '';
      const [b, tx] = await Promise.allSettled([send('COASTER_WALLET_BALANCE', { pubkey }), send('COASTER_WALLET_HISTORY', { pubkey })]);
      if (b.status === 'fulfilled') memory.sats = b.value.sats; else { memory.noBalance = true; note.textContent = t('The wallet did not share a balance.'); }
      if (tx.status === 'fulfilled') memory.history = tx.value;
      if (b.status === 'rejected' && tx.status === 'rejected') note.textContent = t('The wallet did not answer.');
      paint();
    };
    app.onWallet = refresh;
    paint();
    refresh();
    const [before, after] = tSec('{{amount}} sats').split('{{amount}}');
    return [
      h('div.balance', null, h('div.balance-amount', null, before, amount, after), h('div.item-actions', null, eye, iconButton('refresh', t('Refresh'), refresh))),
      note,
      h('div.buttons', null, h('button.primary', { onclick: () => sendSheet(app, pubkey, refresh) }, t('Send')), h('button', { onclick: () => receiveSheet(pubkey, meta, refresh) }, t('Receive'))),
      h('div.rows.wallet-rows', null, saved),
      list,
      h('button.link', { onclick: () => disconnect(app, pubkey, meta, reload) }, t('Disconnect wallet')),
    ];
  }

  function history(txs, money) {
    if (!txs.length) return [h('p.note', null, t('No payments yet.'))];
    return [h('h2.group', null, t('Payments')), h('ul.list', null, txs.map((x) => h('li.item', null,
      h('div.item-main', null, icon(x.incoming ? 'down' : 'up'),
        h('span.who', null, h('span.who-name', { dir: 'auto' }, x.memo || (x.incoming ? t('Received') : t('Sent'))), h('span.who-sub', null, x.at ? self.PanelSites.ago(x.at * 1000) : '')),
        h('span.tx-amount', null, (x.incoming ? '+' : '−') + money(x.sats))))))];
  }

  // ---- the copy on relays ----
  const backupWords = (b) => (!b ? t('Checking…') : { current: t('Backed up'), none: t('Not backed up'), stale: t('Not backed up') }[b.state] || t('Couldn’t check'));

  function backupSheet(pubkey, memory, changed, reload) {
    sheet(t('Wallet backup'), ({ redraw, close }) => {
      const b = memory.backup;
      const set = (next) => { memory.backup = next; changed(); redraw(); };
      const look = async () => set(await BACKUP.check(pubkey));
      if (!b) look();
      const save = async () => { await BACKUP.save(pubkey); set({ state: 'current' }); UI.toast(t('Wallet backed up')); };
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
        h('p.backup-state', { role: 'status' }, b ? icon(state === 'current' ? 'check' : 'warn') : h('span.spinner'), h('span', null, line)),
        h('p.note', null, tSec('The connection is encrypted with this account’s key and kept on its relays. Coaster and Sidecar can both restore it.')),
        b ? h('div.buttons', null,
          UI.act(t('Back up'), () => (risky ? sure(t('Replace the backup?'), state === 'stale'
            ? t('Your relays hold a different wallet. Backing up replaces it. Restore it first if you still need it.')
            : t('Coaster couldn’t check what your relays hold. Backing up replaces it.'), t('Replace backup'), save) : save()), state === 'current' ? '' : 'primary'),
          risky ? UI.act(t('Restore'), () => sure(t('Replace this wallet?'), tSec('The wallet connected now is replaced by the one in the backup.'), t('Replace wallet'), restore)) : null) : null,
        h('div.links', null,
          b && state === 'unknown' ? h('button.link', { onclick: () => { set(null); } }, t('Check again')) : null,
          b && state !== 'none' ? h('button.link', { onclick: () => sure(t('Delete the backup?'), t('The connected wallet stays. Some relays may keep a copy.'), t('Delete backup'), remove) }, t('Delete backup')) : null),
      ].filter(Boolean);
    });
  }
  // One question, asked before something is replaced or deleted.
  function sure(title, words, label, action) {
    sheet(title, ({ close }) => [h('p', null, words), form({ fields: [], submit: label, danger: true, cancel: close, action: async () => { await action(); close(); } })]);
  }

  function disconnect(app, pubkey, meta, reload) {
    sheet(t('Disconnect wallet'), ({ close }) => [
      meta.relay ? h('p', null, tSec('Connected through {{relay}}', { relay: meta.relay })) : null,
      h('p', null, tSec('Coaster forgets the connection. To end it for good, delete it in your wallet too.')),
      form({ fields: [], submit: t('Disconnect'), danger: true, cancel: close, action: async () => { await send('COASTER_WALLET_DISCONNECT', { pubkey }); known.delete(pubkey); close(); await reload(); UI.toast(tSec('Wallet disconnected')); } }),
    ].filter(Boolean));
  }

  // ---- sending: what to pay, then a look at what the invoice says, then pay ----
  function sendSheet(app, pubkey, refresh) {
    sheet(t('Send'), ({ body, close, redraw }) => {
      const to = text({ 'data-first': '', placeholder: 'name@example.com' });
      const amount = h('input', { type: 'number', min: 1, step: 1, inputMode: 'numeric' });
      const comment = text({ maxLength: 200 });
      const forAddress = h('div', { hidden: true }, field(t('Amount in sats'), amount), field(t('Message (optional)'), comment));
      to.addEventListener('input', () => { forAddress.hidden = !/@/.test(to.value); });
      return form({
        fields: [field(t('Lightning address or invoice'), to), forAddress],
        submit: t('Review'),
        action: async () => {
          const r = await send('COASTER_WALLET_REVIEW', { to: to.value, amount: amount.value, comment: comment.value });
          review(app, pubkey, r, { body, close, redraw, refresh });
        },
      });
    });
  }
  function review(app, pubkey, r, { body, close, redraw, refresh }) {
    let armed = 0;
    const [before, after] = tSec('{{amount}} sats').split('{{amount}}');
    const me = app.state.accounts.find((a) => a.pubkey === pubkey);
    const label = tSec('Pay {{amount}} sats', { amount: num(r.sats) });
    const f = form({
      fields: [], submit: r.large ? tSec('Confirm amount above') : label, cancel: redraw,
      action: async () => {
        // A large amount takes a second press, a moment later.
        if (r.large && Date.now() - armed > LARGE_WINDOW_MS) { armed = Date.now(); pay.textContent = label; return; }
        await send('COASTER_WALLET_PAY', { pubkey, invoice: r.invoice });
        refresh();
        body.replaceChildren(h('div.person', null, icon('check'), h('h2', { tabIndex: -1 }, tSec('Paid {{amount}} sats', { amount: num(r.sats) }))),
          h('div.buttons', null, h('button.primary', { onclick: close }, t('Done'))));
        UI.say(tSec('Paid {{amount}} sats', { amount: num(r.sats) }));
      },
    });
    const pay = f.querySelector('.primary');
    body.replaceChildren(...[
      h('div.amount', null, before, h('strong', null, num(r.sats)), after),
      r.address ? h('div.row', null, h('span.row-key', null, t('To')), h('span.row-val', null, r.address)) : null,
      r.memo ? h('div.row', null, h('span.row-key', null, t('Memo')), h('span.row-val', { dir: 'auto' }, r.memo)) : null,
      h('div.block', null, h('div.block-label', null, tSec('Paying from')), h('div.person-line', null, ...UI.who(me))),
      f,
    ].filter(Boolean));
    pay.focus();
  }

  // ---- receiving ----
  const PRESETS = [21, 100, 1000, 10000];
  function receiveSheet(pubkey, meta, refresh) {
    let timer = null;
    let over = false;
    sheet(t('Receive'), ({ body, close }) => {
      // With an address the code comes first, so the panel opens on it and not in the amount.
      const amount = h('input', { type: 'number', min: 1, step: 1, inputMode: 'numeric', ...(meta.lud16 ? {} : { 'data-first': '' }) });
      const memo = text({ maxLength: 200 });
      const presets = PRESETS.map((n) => h('button', { onclick: () => { amount.value = n; mark(); }, 'aria-label': t('{{amount}} sats', { amount: num(n) }) }, num(n)));
      const mark = () => presets.forEach((b, i) => b.setAttribute('aria-pressed', String(Number(amount.value) === PRESETS[i])));
      amount.addEventListener('input', mark);
      mark();
      return [
        meta.lud16 ? h('div.address', null, h('div.block-label', null, t('Lightning address')),
          UI.qr('lightning:' + meta.lud16, t('QR code of your Lightning address'), 'logo'),
          h('div.npub-row', null, h('span', null, meta.lud16), UI.copyIcon(meta.lud16, t('Copy address')))) : null,
        form({
          fields: [field(t('Amount in sats'), amount), h('div.presets', null, presets), field(t('Memo (optional)'), memo)],
          submit: t('Create invoice'),
          action: async () => {
            if (!(Math.floor(Number(amount.value)) >= 1)) return t('Enter an amount in sats.');
            const { invoice, sats } = await send('COASTER_WALLET_RECEIVE', { pubkey, sats: amount.value, memo: memo.value });
            if (over) return;
            const status = h('p.note', { role: 'status' }, t('Waiting for payment…'));
            const [before, after] = tSec('{{amount}} sats').split('{{amount}}');
            body.replaceChildren(h('div.amount', null, before, h('strong', null, num(sats)), after),
              UI.qr(invoice.toUpperCase(), t('QR code of this invoice')), status,
              h('div.buttons', null, UI.copyButton(invoice, t('Copy invoice')), h('button.primary', { onclick: close }, t('Done'))));
            const poll = async () => {
              const paid = await send('COASTER_WALLET_PAID', { pubkey, invoice }).catch(() => false);
              if (over) return;
              if (!paid) { timer = setTimeout(poll, PAID_POLL_MS); return; }
              status.replaceChildren(icon('check'), ' ', t('Received'));
              status.classList.add('done');
              refresh();
            };
            poll();
          },
        }),
      ].filter(Boolean);
    }, { onClose: () => { over = true; clearTimeout(timer); } });
  }

  self.PanelWallet = { tab };
})();
