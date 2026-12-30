// The approval card: what a site is asking for, who would do it, and the answers.
//
// ONE CARD, drawn by both the panel (sidepanel.js) and the popup (prompt.js). Everything on it
// that a site wrote goes through textContent, and what the worker is sent back is only a
// choice: it checks each one again before acting on it (rpc.js, payments.js).
//
//   const card = ApprovalCard.draw(root, { ids, data, members });
//   card.needPin()   the keystore locked while the card was up
(function () {
  'use strict';
  const I18N = self.SidecarI18n;
  const { t, tn, tSec } = I18N;
  const { h, whyLocked, icon, send, errorText, unlockProblem, avatar, nameOf, shortNpub, short, num, stack, lockup, amountInput } = self.CoasterUI;
  const Kinds = self.CoasterKinds;
  const RELAX_MS = 30 * 60000;
  const LARGE_WINDOW_MS = 15000; // how long the first press on a large payment stays armed
  const MAX_TEXT = 5000;

  const isDecrypt = (m) => m === 'nip04.decrypt' || m === 'nip44.decrypt';
  const isEncrypt = (m) => m === 'nip04.encrypt' || m === 'nip44.encrypt';
  const eventOf = (data) => (data.params && (data.params.event || data.params)) || {};

  // A site opened a text that holds a secret. The line under the host names it and nothing more:
  // most of the time an app is only loading messages. Same words as Sidecar's.
  function secretAsk(kind) {
    if (kind === 'wallet') return tSec('wants to read a wallet connection');
    if (kind === 'signer') return tSec('wants to read a remote signer connection');
    if (kind === 'seed') return tSec('wants to read a recovery phrase');
    return tSec('wants to read a message that contains a private key');
  }
  function secretNote(w) {
    if (w.kind === 'wallet') return tSec('Apps read this to connect a wallet. Allow it only if you use this wallet here. This site won’t ask again for the same one.');
    if (w.kind === 'signer') return tSec('Apps read this to connect a signer. Allow it only if you use this signer here. This site won’t ask again for the same one.');
    if (w.kind === 'seed') return tSec('Whoever has this phrase can take everything in the wallet. Allow it only if you use that wallet on this site, or are restoring it here. This site won’t ask again for the same one.');
    const whose = w.whose === 'other' ? tSec('It isn’t the key to any of your saved accounts.') + ' '
      : w.whose === 'locked' ? tSec('A password locks the key, so it can’t be checked against your accounts.') + ' ' : '';
    return whose + tSec('Apps open your messages when you sign in. Allow this only if you trust this site with the key. It won’t ask again for this message.');
  }

  // What the site wants to read, with its icon, in the box under the account. Only on a card that opens
  // a text holding a secret: those sign nothing, so the account needs no Signing as above it.
  const SECRET_ICONS = { wallet: 'wallet', signer: 'link', seed: 'list', 'private-key': 'key' };
  function secretName(kind) {
    if (kind === 'wallet') return tSec('Wallet connection');
    if (kind === 'signer') return tSec('Remote signer');
    if (kind === 'seed') return tSec('Recovery phrase');
    return tSec('Private key');
  }
  function readsSecret(data) {
    return !!(data && data.secretWarning && data.secretWarning.direction !== 'encrypt');
  }

  function askText(data, count) {
    const m = data.method;
    if (data.refused) return tSec('asked for a payment Coaster can’t make');
    if (m === 'sendPayment') return tSec('wants to send a Lightning payment');
    if (data.secretWarning && /^(decrypt|read-secret)$/.test(data.secretWarning.direction)) return secretAsk(data.secretWarning.kind);
    if (data.secretWarning && data.secretWarning.direction === 'read-wallet') {
      return data.secretWarning.kind === 'seed' ? tSec('wants to read your wallet’s recovery phrase') : tSec('wants to read your wallet connection');
    }
    if (m === 'signEvent') {
      const kind = eventOf(data).kind;
      return count > 1
        ? tn('wants to sign {{count}} event: {{kind}}', 'wants to sign {{count}} events: {{kind}}', count, { kind: Kinds.name(kind) })
        : tSec('wants to sign: {{kind}}', { kind: Kinds.name(kind) });
    }
    if (isEncrypt(m) && count > 1) return tn('wants to encrypt {{count}} message', 'wants to encrypt {{count}} messages', count);
    const asks = {
      getPublicKey: tSec('wants to see your public key (npub)'),
      getRelays: tSec('wants to read your relay list'),
      'nip04.encrypt': tSec('wants to encrypt a message (NIP-04)'),
      'nip04.decrypt': tSec('wants to decrypt a message (NIP-04)'),
      'nip44.encrypt': tSec('wants to encrypt a message (NIP-44)'),
      'nip44.decrypt': tSec('wants to decrypt a message (NIP-44)'),
      'webln.getInfo': tSec('wants to see your wallet info'),
      'webln.getBalance': tSec('wants to see your wallet balance'),
      'webln.makeInvoice': tSec('wants to create a Lightning invoice'),
    };
    return asks[m] || tSec('wants to {{method}}', { method: String(m).slice(0, 60) });
  }

  // ---- what is being signed ----
  const row = (k, v, cls) => h('div.row' + (cls ? '.' + cls : ''), null, h('span.row-key', null, k), h('span.row-val', { dir: 'auto' }, v));

  // Long text shows a few lines and opens on request. Nothing in it is turned into a link or a
  // picture: a card that loaded what a site wrote would tell that site it is being read.
  function textBlock(text, cls) {
    const full = String(text);
    const cut = full.length > MAX_TEXT ? full.slice(0, MAX_TEXT) + '…' : full;
    const box = h('div.content' + (cls ? '.' + cls : ''), { dir: 'auto' }, cut);
    if (cut.length < 280 && cut.split('\n').length < 7) return box;
    box.classList.add('clamped');
    const more = h('button.link', {
      'aria-expanded': 'false',
      onclick: () => {
        const open = !box.classList.toggle('clamped');
        more.textContent = open ? t('Show less') : t('Show more');
        more.setAttribute('aria-expanded', String(open));
      },
    }, t('Show more'));
    return h('div', null, box, more);
  }
  function disclosure(closed, open, build) {
    let body = null;
    const btn = h('button.link', {
      'aria-expanded': 'false',
      onclick: () => {
        if (body) { body.remove(); body = null; } else { body = build(); wrap.append(body); }
        btn.textContent = body ? open : closed;
        btn.setAttribute('aria-expanded', String(!!body));
      },
    }, closed);
    const wrap = h('div.disclosure', null, btn);
    return wrap;
  }

  // Text an app stores is often not for reading: a wallet connection, a list, encoded data.
  // Say which, and keep the text itself behind a link.
  function describeSealed(text) {
    const d = self.SidecarSealedSummary.describe(text);
    if (!d) return '';
    const hosts = (d.hosts || []).join(', ');
    switch (d.kind) {
      case 'wallet': return hosts ? tSec('A wallet connection through {{hosts}}', { hosts }) : tSec('A wallet connection');
      case 'signer': return hosts ? tSec('A remote signer connection through {{hosts}}', { hosts }) : tSec('A remote signer connection');
      case 'private-key': return tSec('A private key');
      case 'seed': return tSec('A recovery phrase');
      case 'sealed': return tSec('A sealed message');
      case 'link': return tSec('A link to {{host}}', { host: d.host });
      case 'list': return tn('A list of {{count}} item', 'A list of {{count}} items', d.count);
      case 'encoded': return tSec('Encoded data, {{count}} characters', { count: num(d.length) });
      case 'object': return tn('Data with {{count}} field: {{names}}', 'Data with {{count}} fields: {{names}}', d.count,
        { names: d.names.join(', ') + (d.more ? ', …' : '') });
      default: return '';
    }
  }
  function sealed(label, text) {
    const said = describeSealed(text);
    return h('div.block', null, h('div.block-label', null, label),
      said ? h('div', null, said) : textBlock(text),
      said ? disclosure(tSec('Show details'), tSec('Hide details'), () => textBlock(text, 'mono')) : null);
  }

  function httpAuth(ev, data) {
    const info = self.SidecarEventSummary.httpAuth(ev, { host: data.host, origin: data.pageOrigin });
    if (!info) return [];
    const where = info.urlStatus === 'valid' ? info.host
      : info.urlStatus === 'multiple' ? tSec('More than one address is named')
        : info.urlStatus === 'invalid' ? tSec('Not a valid web address') : tSec('No address is named');
    return [
      row(tSec('Signs in to'), where),
      row(tSec('Method'), info.methodStatus === 'valid' ? info.method : info.methodStatus === 'multiple' ? tSec('More than one') : tSec('None')),
      info.crossOrigin && info.targetDisplay && info.pageDisplay
        ? caution(tSec('This goes to {{target}}, which isn’t this page’s origin ({{page}}).', { target: info.targetDisplay, page: info.pageDisplay })) : null,
    ];
  }

  function eventBody(data) {
    const ev = eventOf(data);
    const S = self.SidecarEventSummary;
    const raw = String(ev.content == null ? '' : ev.content);
    const out = [row(tSec('Kind'), Kinds.label(ev.kind))];
    const tags = Array.isArray(ev.tags) ? ev.tags : [];
    // What a deletion reaches: how many things it names, or which relays a Request to Vanish is for.
    if (data.deletionCount) out.push(row(tSec('Items to delete'), num(data.deletionCount)));
    const relays = ev.kind === 62 ? tags.filter((x) => Array.isArray(x) && x[0] === 'relay' && x[1]).map((x) => String(x[1])) : [];
    if (relays.length) {
      out.push(row(tSec('Relays'), relays.includes('ALL_RELAYS') ? tSec('All relays')
        : [...new Set(relays.map((r) => r.replace(/^wss?:\/\//i, '').replace(/\/$/, '')))].join(', ').slice(0, 120)));
    }
    if (tags.length) out.push(row(tSec('Tags'), tSec('{{count}} ({{names}})', { count: num(tags.length), names: S.tagNames(tags) })));
    const rpc = S.jsonRpc(raw);
    if (rpc) out.push(row(tSec('Method'), String(rpc.method).slice(0, 60)));
    out.push(...httpAuth(ev, data));
    // A Request to Vanish says so in a box of its own (dangers), and a trusted site past its limit
    // needs to hear that, not what a deletion is.
    const warning = data.manyDeletions
      ? tSec('This site is deleting a lot. If you sign, it can delete {{max}} more before Coaster asks again.', { max: num(data.manyDeletions.max) })
      : ev.kind === 62 ? '' : Kinds.warning(ev.kind);
    if (warning) out.push(Kinds.isNote(ev.kind) ? h('p.note', null, warning) : caution(warning));
    if (data.sealed) out.push(sealed(tSec('Sealed content'), data.sealed));

    const noteLike = ev.kind === 1 || ev.kind === 6 || ev.kind === 16;
    if (raw && !data.sealed) {
      const fields = noteLike ? null : S.fields(raw);
      const said = noteLike || fields ? '' : describeSealed(raw);
      const reaction = noteLike || fields || said ? null : S.reaction(ev);
      if (fields) {
        out.push(...fields.rows.map(([k, v]) => row(k, v)));
        if (fields.more > 0) out.push(h('p.note', null, tn('+{{count}} more field', '+{{count}} more fields', fields.more)));
      } else if (said) out.push(h('div.content', null, said));
      else if (reaction) out.push(h('div.reaction', null, reaction.glyph));
      else {
        let text = raw;
        if (ev.kind !== 1) { try { const inner = JSON.parse(raw); if (inner && typeof inner.content === 'string') text = inner.content; } catch (_) {} }
        out.push(textBlock(text));
      }
    }
    out.push(disclosure(tSec('Show event'), tSec('Hide event'), () => h('pre.content.mono', null, JSON.stringify(ev, null, 2))));
    return out;
  }

  function batchBody(members) {
    return members.map((m) => {
      const text = m.method === 'signEvent' ? m.content : m.plaintext;
      const said = text ? describeSealed(text) : '';
      const to = isEncrypt(m.method) ? row(tSec('To'), m.toSelf ? tSec('yourself') : m.peerNpub ? short(m.peerNpub, 10, 6) : '—') : null;
      return h('div.block', null, to, said ? h('div', null, said) : text ? textBlock(text) : h('div.note', null, tSec('No text')),
        m.event ? disclosure(tSec('Show event'), tSec('Hide event'), () => h('pre.content.mono', null, JSON.stringify(m.event, null, 2))) : null);
    });
  }

  // Who a zap is for: the name from their profile, and always the npub, since anyone can take a
  // name. The name is found while the card is up, so the npub stands alone until then.
  function party(data) {
    const pk = data.zapRecipient;
    const name = h('span.who-name', { dir: 'auto', 'data-party': pk });
    const paint = () => {
      const found = self.CoasterProfiles.nameFor(pk);
      for (const el of [name, ...document.querySelectorAll('.card [data-party="' + pk + '"]')]) el.textContent = found;
    };
    paint();
    self.CoasterProfiles.names([pk], paint).catch(() => {});
    const line = row(data.zapNamedByInvoice ? tSec('To') : tSec('Zap for'), '');
    line.lastChild.append(name, h('span.who-sub', null, short(data.zapRecipientNpub, 10, 6)));
    line.classList.add('party');
    return line;
  }

  function paymentBody(data) {
    const [before, after] = tSec('{{amount}} sats').split('{{amount}}');
    const out = [h('div.amount', null, before, h('strong', null, num(data.amountSats)), after)];
    if (data.zapRecipientNpub) {
      out.push(party(data));
      if (!data.zapNamedByInvoice) out.push(h('p.note', null, tSec('The invoice doesn’t say who it pays.')));
    }
    if (data.payee) out.push(row(tSec('Node'), short(data.payee, 10, 8), 'mono'));
    if (data.memo) out.push(row(tSec('Memo'), String(data.memo).replace(/\s+/g, ' ').slice(0, 200)));
    else if (!data.zapRecipientNpub) out.push(row(tSec('Memo'), data.hasDescriptionHash ? tSec('Hidden in invoice (hash only)') : tSec('Not included in invoice')));
    if (data.zapAmountMismatch) out.push(caution(tSec('This invoice amount does not match the zap you just signed. Check the amount carefully before paying.')));
    out.push(disclosure(tSec('Show invoice'), tSec('Hide invoice'), () => h('div.content.mono', null, data.invoice)));
    return out;
  }

  const caution = (text) => h('p.caution', null, icon('warn'), h('span', null, text));

  // Warnings that hold the approve buttons until each is acknowledged.
  function dangers(data) {
    const secret = (kind) => (kind === 'wallet' ? tSec('a wallet connection') : kind === 'signer' ? tSec('a remote signer connection')
      : kind === 'private-key' ? tSec('a private key') : kind === 'seed' ? tSec('a recovery phrase') : tSec('a secret'));
    const out = [];
    if (data.method === 'signEvent' && eventOf(data).kind === 62) {
      out.push([tSec('This action erases data'), Kinds.warning(62), tSec('This can’t be undone.')]);
    }
    const s = data.suspicious;
    if (s && s.type === 'script-injection') {
      out.push([tSec('Suspicious script detected'), tSec('This event contains script or JavaScript code that looks like a malicious payload or worm.'),
        tSec("Publishing this could compromise other users or your account. If you didn't write it, don't allow it.")]);
    } else if (s) {
      out.push([tSec('This event contains a secret'), tSec('This event contains {{secret}}. Signing it could expose your wallet or account.', { secret: secret(s.secretKind) }),
        tSec("Never sign or publish wallet connections, remote signer URLs, or private keys unless you are certain. If you didn't mean to do this, don't allow it.")]);
    }
    const w = data.secretWarning;
    if (w && w.direction === 'decrypt') {
      out.push([tSec('This message contains your own private key'), tSec('It’s the key to {{name}}. Any site that reads it can control the account.', { name: w.name }),
        tSec('If you allow it, this site won’t ask about this message again.')]);
    } else if (w && w.direction === 'encrypt') {
      out.push([tSec('This site is encrypting a secret to someone else'), tSec('This message contains {{secret}} and is being encrypted to another account.', { secret: secret(w.kind) }),
        tSec("Sharing this can give another party control of your wallet or account. If you didn't mean to send it, don't allow it.")]);
    }
    const d = data.destructive;
    if (d) {
      out.push([d.type === 'growth' ? tSec('This may be another account’s list') : tSec('This action erases data'),
        self.SidecarBaseline.describe(d, I18N) || d.message,
        tSec("If you didn't mean to do this, don't allow it. The version on your relays stays as it is.")]);
    }
    return out;
  }

  // ---- the card ----
  function draw(root, { ids, data, members, kept }) {
    const payment = data.method === 'sendPayment';
    const count = ids.length;
    const single = count === 1;
    let signer = null;       // another account picked to sign as, on cards that offer it
    let payer = null;        // another account picked to pay from
    let declined = false;    // "Not now" on the keep-signing offer
    let armed = false;       // the first press on a large payment
    let armTimer = null;
    let unread = 0;          // danger warnings not acknowledged yet
    let busy = false;
    let readyAt = 0;         // the card has only just appeared: see settle()

    const large = payment && data.amountSats >= data.largeSendSats;
    const error = h('p.error', { role: 'alert' });
    const pin = h('input', { type: 'password', autocomplete: 'off', 'data-secret': '', 'aria-label': tSec('PIN or passphrase'), placeholder: tSec('PIN or passphrase') });
    const pinBox = h('div.field', { hidden: !data.needUnlock }, pin);
    const askPin = () => { pinBox.replaceChildren(whyLocked(), pin); pin.focus({ preventScroll: true }); };
    const approve = h('button.primary', { onclick: () => decide('once') });
    const reject = h('button', { onclick: () => decide('reject') }, data.refused ? t('Close') : single ? t('Reject') : t('Reject all'));
    const off = h('button.link', { onclick: () => decide('disable_invoices') }, tSec('Disable invoices on this site.'));
    const accountBox = h('div.block.signer');
    const offerBox = h('div.offer', { hidden: true });
    const hint = h('button.link.hint-line', { hidden: true, onclick: () => decide('relax', { relaxMs: RELAX_MS }) }, tSec('Keep signing as {{name}} for 30 minutes', { name: nameOf({ pubkey: data.activePubkey, npub: data.npub, name: data.accountName }) }));

    // ---- payment only: a daily allowance ----
    const budgetOn = h('input', { type: 'checkbox' });
    const budget = amountInput({ 'aria-label': tSec('Daily budget in sats') });
    budget.value = String(Math.max((data.amountSats || 0) * 5, 5000));
    budget.disabled = true;
    const budgetBox = h('div.allowance', null,
      h('label.check', null, budgetOn, h('span', null, tSec('Allow this site to spend up to'))),
      h('div.allowance-amount', null, budget, h('span', null, tSec('sats / day without asking'))));
    budgetOn.addEventListener('change', () => { budget.disabled = !budgetOn.checked; if (budgetOn.checked) budget.focus(); });
    const bind = h('input', { type: 'checkbox' });
    const bindBox = h('label.check', { hidden: true }, bind, h('span'));

    // A new card puts its button where the last card's was, so the second half of a double-click
    // would answer a question nobody has read. Nothing works for a moment, Reject included: on a
    // payment it sits where the last card had its main button. The same after the first press on a
    // large payment and after "I understand". A press during the wait starts a shorter one, so a
    // held-down Enter never gets through. As in Sidecar, the buttons keep their look meanwhile:
    // graying them for 0.6 s on every card reads as a fault.
    const SETTLE_MS = 600;
    const settle = () => { readyAt = Date.now() + SETTLE_MS; };
    function tooSoon() {
      const now = Date.now();
      if (now >= readyAt) return false;
      readyAt = Math.max(readyAt, now + SETTLE_MS / 2);
      return true;
    }

    function paint() {
      const held = unread > 0 || busy;
      approve.disabled = held;
      reject.disabled = busy;
      if (trust) trust.disabled = held;
      off.disabled = reject.disabled;
      for (const b of [hint, ...offerBox.querySelectorAll('button')]) b.disabled = held;
      approve.textContent = data.needUnlock && !data.needApproval ? t('Unlock & continue')
        : payment ? (large && !armed ? tSec('Confirm amount above') : tSec('Pay {{amount}} sats', { amount: num(data.amountSats) }))
          : data.method === 'signEvent' ? (single ? t('Sign') : t('Sign all {{count}}', { count: num(count) }))
            : data.scope === 'webln' ? tSec('Allow this session')
              : data.secretWarning && /^read-/.test(data.secretWarning.direction) ? tSec('Allow')
                : single ? t('Allow once') : t('Allow all {{count}}', { count: num(count) });
    }

    // ---- who ----
    // Another request joined this card and it is drawn again: the account picked on it stays picked.
    if (kept && (data.otherAccounts || []).some((a) => a.pubkey === kept)) signer = kept;
    const asked = { pubkey: payment ? data.payerPubkey : data.activePubkey, npub: data.npub, name: data.accountName, picture: data.accountPicture };
    const choices = payment ? data.payFromOptions || [] : data.otherAccounts || [];
    const elsewhere = !payment && data.wrongAccountEscape ? data.allAccounts || [] : [];
    function paintAccount() {
      const picked = choices.find((a) => a.pubkey === (payment ? payer : signer)) || asked;
      const inside = [avatar(picked), h('span.who', null, h('span.who-name.name', { dir: 'auto' }, nameOf(picked)), h('span.who-sub', null, shortNpub(picked)))];
      // As in Sidecar: with another account to pick, the account itself opens the list.
      const box = h('div.panel-box');
      if (choices.length || elsewhere.length) {
        let menu = null;
        const line = h('button.account-line', {
          title: payment ? t('Pay from a different account') : tSec('Use a different account'), 'aria-expanded': 'false',
          onclick: () => {
            if (menu) { menu.remove(); menu = null; } else box.append(menu = accountMenu(picked));
            line.setAttribute('aria-expanded', String(!!menu));
          },
        }, ...inside, icon('chevron'));
        box.append(line);
      } else box.append(h('div.account-line', null, ...inside));
      accountBox.replaceChildren(...(readsSecret(data) ? [] : [h('div.block-label', null, payment ? tSec('Paying from') : tSec('Signing as'))]), box);
      bindBox.hidden = !(payment && payer);
      if (bindBox.hidden) bind.checked = false;
      else bindBox.lastChild.textContent = t('Use {{name}} for all further payments on this site', { name: nameOf(picked) });
    }
    function accountMenu(picked) {
      const option = (a, onclick, on) => h('button.option' + (on ? '.on' : ''), { onclick }, avatar(a),
        h('span.who', null, h('span.who-name.name', { dir: 'auto' }, nameOf(a)), h('span.who-sub', null, shortNpub(a))), on ? icon('check') : null);
      const menu = h('div.menu');
      if (choices.length) {
        menu.append(...[asked, ...choices].map((a) => option(a, () => {
          const other = a.pubkey === asked.pubkey ? null : a.pubkey;
          if (payment) payer = other; else signer = other;
          paintAccount();
          accountBox.querySelector('button').focus();
          paintOffer();
        }, a.pubkey === picked.pubkey)));
      }
      if (elsewhere.length) {
        // These accounts are not signed in here, so signing as one would post under a name the
        // site is not showing. The only honest switch is to stop and sign in again.
        menu.append(h('p.note', null, tSec('Not signed in here. Choosing one cancels this request and makes that account active. Then switch to it on the site, or sign in with it.')),
          ...elsewhere.map((a) => option(a, () => decide('detach', { detachPubkey: a.pubkey }))));
      }
      return menu;
    }

    // ---- "should it stop asking?" Only after the same thing was approved a few times ----
    function paintOffer() {
      const o = data.graduatedOffer;
      const moved = !!signer;
      const always = o && o.mode === 'always' && data.canKindGrant;
      const shown = single && data.needApproval && !moved && !declined && !payment;
      if (shown && o && (always || o.mode === 'relax')) {
        const kind = Kinds.name(eventOf(data).kind);
        offerBox.hidden = false;
        offerBox.replaceChildren(
          h('p', null, tn("You've signed {{host}} {{count}} times in a row.", "You've signed {{host}} {{count}} times in a row.", o.count, { host: data.host })),
          h('p.note', null, !always ? tSec('Keep signing as {{name}} for 30 minutes.', { name: nameOf(asked) })
            : data.kindDTag != null ? tSec('Keep signing future versions of “{{d}}” without asking.', { d: data.kindDTag })
              : tSec('Keep signing future {{kind}} events without asking.', { kind })),
          h('div.buttons', null,
            h('button.soft', { onclick: () => (always ? decide('once', { alwaysKind: true }) : decide('relax', { relaxMs: RELAX_MS })) },
              always ? t('Always sign') : t('Sign for 30 min')),
            h('button.quiet', { onclick: () => { if (tooSoon()) return; declined = true; paintOffer(); } }, t('Not now'))));
      } else offerBox.hidden = true;
      hint.hidden = !(shown && !o && data.relaxHint);
      paint();
    }

    // Trust is not offered where it would not stop the asking, nor next to a warning.
    const offerTrust = !payment && !data.refused && single && data.needApproval && data.method !== 'signEvent' &&
      !data.sharedIdentity && !data.suspicious && !data.secretWarning;
    const trust = offerTrust ? h('button.soft', { onclick: () => decide('trust') }, t('Trust this site')) : null;

    // ---- the answer ----
    async function decide(action, extra) {
      if (busy || (!data.refused && tooSoon())) return;
      error.textContent = '';
      // The first press on a large payment only arms it, before any PIN is spent.
      if (action === 'once' && large && !armed) {
        armed = true;
        clearTimeout(armTimer);
        armTimer = setTimeout(() => { armed = false; paint(); }, LARGE_WINDOW_MS);
        settle(); // two presses, not one double-click
        paint();
        return;
      }
      let out = { ...extra };
      if (payment && action === 'once') {
        if (budgetOn.checked) {
          const n = Math.floor(Number(budget.value));
          if (!(n >= 1)) { error.textContent = tSec('Enter a budget in sats, or uncheck the box.'); return; }
          action = 'budget';
          out = { ...out, budgetSats: n, perPaymentSats: 0 };
        }
        if (payer) out = { ...out, payFromPubkey: payer, bindPayer: bind.checked };
      }
      if (signer) out.switchToPubkey = signer;
      if (declined) out.declineGraduated = true;
      if (data.needUnlock && action !== 'reject' && action !== 'disable_invoices' && !pin.value) {
        error.textContent = t('Enter your PIN.');
        pin.focus();
        return;
      }
      busy = true;
      paint();
      try {
        if (data.needUnlock && action !== 'reject' && action !== 'disable_invoices') {
          const problem = unlockProblem(await send('COASTER_UNLOCK', { pin: pin.value }));
          pin.value = '';
          if (problem) { error.textContent = problem; pin.focus(); return; }
          // A failure after this point must not ask for the PIN again.
          data.needUnlock = false;
          pinBox.hidden = true;
        }
        await send('COASTER_PROMPT_RESULT', { ids, action, extra: out });
        // Stays busy: whoever drew this card replaces it.
        return;
      } catch (e) {
        error.textContent = errorText(e);
      } finally {
        if (error.textContent) { busy = false; paint(); }
      }
    }
    pin.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !approve.disabled) approve.click(); });

    // ---- putting it together ----
    // The logo first, as in Sidecar: the panel behind is blurred, so the card says whose question this is.
    const body = h('div.card-body');
    body.append(lockup(), h('h1.host', null, data.host));
    if (data.hiddenTabId != null) {
      body.append(h('p.note', null, t('From a tab that isn’t in view.'), ' ',
        h('button.link', { onclick: () => send('COASTER_SHOW_TAB', { tabId: data.hiddenTabId }).catch(() => {}) }, t('Show tab'))));
    }
    body.append(h('p.ask', null, askText(data, count)));
    if (data.refused) {
      body.append(h('p', null, data.refused === 'no-amount'
        ? tSec('This invoice has no amount, and Coaster only pays an invoice that states one, so nothing was paid.')
        : tSec('Coaster can’t pay more than {{max}} sats at once, so nothing was paid.', { max: num(data.maxSats) })));
    } else {
      const list = dangers(data);
      unread = list.length;
      for (const [title, what, hint] of list) {
        const ok = h('button', { onclick: () => { if (tooSoon()) return; settle(); unread--; ok.remove(); paint(); } }, tSec('I understand'));
        body.append(h('section.danger', null, h('h2', null, icon('warn'), h('span', null, title)), h('p', null, what), h('p.note', null, hint), ok));
      }
      if (data.sharedIdentity) body.append(h('p.note', null, tSec('Multiple accounts are signed in here.'), ' ', h('strong', null, tSec('Confirm who’s posting each time.'))));
      paintAccount();
      body.append(accountBox);

      const peer = () => (data.params && data.params.pubkey === data.activePubkey ? tSec('yourself')
        : data.peerNpub ? short(data.peerNpub, 10, 6) : '—');
      const about = h('div.block.about.panel-box');
      if (payment) about.append(...paymentBody(data));
      else if (!single && members.length) about.append(...batchBody(members));
      else if (data.method === 'signEvent') about.append(...eventBody(data).filter(Boolean));
      else if (readsSecret(data)) {
        // A message in a conversation may be one you sent, so it says With and not From. One you
        // sealed to yourself names nobody: the account is right above.
        const kind = data.secretWarning.kind;
        about.append(h('div.secret-item', null, h('span.secret-icon', null, icon(SECRET_ICONS[kind] || 'key')),
          h('span.who', null, h('span.who-name', null, secretName(kind)),
            data.params && data.params.pubkey !== data.activePubkey ? h('span.who-sub', null, tSec('With {{name}}', { name: peer() })) : null)));
      } else if (isDecrypt(data.method)) about.append(row(tSec('From'), peer()));
      else if (isEncrypt(data.method)) {
        about.append(row(tSec('To'), peer()));
        const plain = String((data.params && data.params.plaintext) || '');
        if (plain && !data.secretWarning) about.append(sealed(tSec('Sealing'), plain));
      }
      if (about.childNodes.length) body.append(about);

      const self_ = data.params && data.params.pubkey === data.activePubkey;
      if (isDecrypt(data.method) && !data.secretWarning && !self_) {
        body.append(h('p.note', null, tSec('Allowing lets {{host}} decrypt your messages for about a minute, enough to load a conversation or inbox without asking for each one.', { host: data.host })));
      }
      if (data.secretWarning && data.secretWarning.direction === 'read-wallet') {
        body.append(h('p.note', null, data.secretWarning.kind === 'seed'
          ? tSec('Whoever has this phrase can take everything in the wallet. Allow it only if you use that wallet on this site, or are restoring it here. This site won’t ask again for the same one.')
          : tSec('Apps read this to connect your wallet, as when you log in or restore one. Allow it only if you just did that here. This site won’t ask again.')));
      }
      if (data.secretWarning && data.secretWarning.direction === 'read-secret') body.append(h('p.note', null, secretNote(data.secretWarning)));
      if (data.scope === 'webln' && !payment) {
        body.append(h('p.note', null, tSec('Allowing lets {{host}} read wallet info from Coaster for the rest of this session.', { host: data.host })));
      }
    }

    const foot = h('div.card-foot');
    if (!data.refused) {
      foot.append(offerBox);
      if (payment) {
        foot.append(bindBox, budgetBox);
      }
      foot.append(pinBox);
    }
    // As in Sidecar: the answer it asks for, trust, and the way out, one under another, so there is
    // nothing beside a button to hit instead. The shortcut comes last, as a line and not a button.
    if (!data.refused) reject.classList.add('quiet');
    foot.append(error);
    if (data.nudgeTrust && trust) foot.append(h('p.note.nudge', null, tSec('Approving this often? Trust {{host}} to stop being asked.', { host: data.host })));
    foot.append(stack(...(data.refused ? [reject] : [approve, trust, reject, hint]).filter(Boolean)));
    if (payment && !data.refused) {
      foot.append(h('p.unexpected', null, tSec('Not expecting this?'), ' ', off));
    }
    settle();
    if (!data.refused) paintOffer(); // paints the buttons too
    root.replaceChildren(h('div.card', { role: 'dialog', 'aria-label': tSec('Approval') }, body, foot));
    if (data.needUnlock) askPin();

    return {
      needPin() {
        if (data.needUnlock) return;
        data.needUnlock = true;
        pinBox.hidden = false;
        paint();
        askPin();
      },
      signer: () => signer,
      destroy() { clearTimeout(armTimer); pin.value = ''; },
    };
  }

  self.ApprovalCard = { draw };
})();
