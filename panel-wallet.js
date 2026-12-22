// The active account's Lightning wallet: connect, balance, send, receive, history.
// The connection itself stays in the worker; nothing here ever sees it again after it is saved.
(function () {
  'use strict';
  const { t, tSec } = self.SidecarI18n;
  const UI = self.CoasterUI;
  const { h, icon, iconButton, send, sheet, form, field, text, secret, num, errorText } = UI;
  const PAID_POLL_MS = 3000;
  const LARGE_WINDOW_MS = 15000;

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
    const anyway = h('div');
    const save = async (force) => { await send('COASTER_WALLET_CONNECT', { pubkey, connection: conn.value, force }); conn.value = ''; known.delete(pubkey); await done(); UI.toast(t('Wallet connected')); };
    return [
      h('h2', null, t('Connect a wallet')),
      meta.unreadable ? h('p.caution', null, icon('warn'), h('span', null, tSec('The saved wallet connection can’t be read. Connect it again.'))) : null,
      h('p', null, t('This account gets a wallet of its own. Make a connection in a wallet that supports Nostr Wallet Connect, such as Alby Hub or Primal, and paste it here.')),
      form({
        fields: [field(tSec('Wallet connection'), conn, tSec('It can spend from your wallet, so set a limit on it there.'))],
        submit: t('Connect'),
        action: async () => {
          anyway.replaceChildren();
          try { await save(false); } catch (e) {
            if (e.key !== 'no-answer') return errorText(e);
            anyway.replaceChildren(h('button.link', { onclick: () => save(true).catch(() => {}) }, t('Save it anyway')));
            return tSec('The wallet did not answer. Check that it is online.');
          }
        },
      }),
      anyway,
    ].filter(Boolean);
  }

  function wallet(app, pubkey, meta, reload) {
    const amount = h('strong', null, '…');
    const note = h('p.note', { role: 'status' });
    const list = h('div');
    const memory = known.get(pubkey) || {};
    known.set(pubkey, memory);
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
  function receiveSheet(pubkey, meta, refresh) {
    let timer = null;
    let over = false;
    sheet(t('Receive'), ({ body, close }) => {
      const amount = h('input', { type: 'number', min: 1, step: 1, inputMode: 'numeric', 'data-first': '' });
      const memo = text({ maxLength: 200 });
      return [
        meta.lud16 ? h('div.block', null, h('div.block-label', null, t('Lightning address')), h('div.npub-row', null, h('span', null, meta.lud16), UI.copyIcon(meta.lud16, t('Copy address')))) : null,
        form({
          fields: [field(t('Amount in sats'), amount), field(t('Memo (optional)'), memo)],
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
