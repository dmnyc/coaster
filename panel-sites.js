// Sites: which account each one signs as, and what it may do without asking.
(function () {
  'use strict';
  const I18N = self.SidecarI18n;
  const { t, tn, tSec } = I18N;
  const UI = self.CoasterUI;
  const { h, icon, send, nameOf, sheet, link, toggle, text, who } = UI;

  const person = (app, pubkey) => app.state.accounts.find((a) => a.pubkey === pubkey) || { pubkey, name: '' };
  const levelName = (level) => ({ trusted: tSec('Trusted'), blocked: tSec('Blocked'), readonly: tSec('Read only') }[level] || tSec('Ask every time'));

  // Which account a site uses, in one line.
  const usedBy = (app, s) => (s.accounts.length ? s.accounts.map((a) => nameOf(person(app, a.pubkey))).join(', ') : t('No account'));

  function row(app, s, onChange) {
    return h('li.item', null, h('button.item-main', { onclick: () => siteSheet(app, s.host, onChange) },
      h('span.who', null, h('span.who-name', null, s.host), h('span.who-sub' + (s.accounts.length ? '.name' : ''), { dir: 'auto' }, usedBy(app, s))),
      // At the end, so that one face or three, every address starts in the same place.
      h('span.stack', null, s.accounts.slice(0, 3).map((a) => UI.avatar(person(app, a.pubkey), 'small'))), icon('next')));
  }

  const findApps = () => h('button.foot-btn', { onclick: () => UI.openList('apps') }, ...UI.footLabel('away', t('Find Nostr apps')));
  function tab(app) {
    const box = h('div');
    const load = async () => {
      const [sites, here] = await Promise.all([send('COASTER_GET_SITES'), UI.currentHost()]);
      if (!sites.length) { box.replaceChildren(h('div.empty', null, h('h2', null, t('No sites yet')), h('p.note', null, t('Sites appear here after you sign in to them with Coaster.')), findApps())); return; }
      const now = sites.find((s) => s.host === here);
      const rest = sites.filter((s) => s !== now);
      box.replaceChildren(...[
        now ? h('h2.group', null, t('This tab')) : null,
        now ? h('ul.list', null, row(app, now, load)) : null,
        now && rest.length ? h('h2.group', null, t('Other sites')) : null,
        rest.length ? h('ul.list', null, rest.map((s) => row(app, s, load))) : null,
        findApps(),
      ].filter(Boolean));
    };
    load().catch((e) => box.replaceChildren(h('p.error', null, UI.errorText(e))));
    return box;
  }

  // The line above the accounts: who the site in front of you signs as. It answers the
  // question a second account raises before it is asked.
  async function here(app, slot) {
    const host = await UI.currentHost();
    const s = host && (await send('COASTER_GET_SITES')).find((x) => x.host === host);
    if (!s || !s.pinned) { slot.replaceChildren(); return; }
    const a = person(app, s.pinned);
    slot.replaceChildren(h('button.here', { onclick: () => siteSheet(app, host, () => here(app, slot)) },
      await UI.siteIcon(host), h('span.who', null,
        h('span.who-sub', { title: host }, host), h('span.who-name.name', { dir: 'auto' }, t('Signs as {{name}}', { name: nameOf(a) }))),
      // Your picture is already in the header and the list, so here it means one thing: this site signs as someone else.
      a.pubkey === app.state.activePubkey ? null : UI.avatar(a, 'small'), icon('next')));
  }

  function siteSheet(app, host, onChange) {
    const mark = h('span.here-icon');
    UI.siteIcon(host).then((found) => mark.replaceWith(found)).catch(() => {});
    const s = sheet(host, () => {
      const box = h('div');
      const draw = async () => {
        const site = (await send('COASTER_GET_SITES')).find((x) => x.host === host);
        if (!site) { s.close(); return; }
        box.replaceChildren(...build(site));
      };
      // `done` is said once it has happened; the choices on this page show their own answer.
      const change = async (type, fields, done) => {
        try { await send(type, { host, ...fields }); if (done) UI.toast(done); } catch (e) { UI.fault(e); }
        await draw();
      };
      // For the sites that ask again when they load: one tap, when this site is the one in front.
      const offerReload = async () => {
        if (await UI.currentHost() !== host) return;
        const tab = await UI.frontTab();
        const slot = box.querySelector('.reload-site');
        slot.replaceChildren(h('button.icon-label', { title: t('Reload {{host}}', { host }), onclick: () => { chrome.tabs.reload(tab.id).catch(() => {}); slot.hidden = true; } }, icon('refresh'), h('span', null, t('Reload client window'))));
        slot.hidden = false;
      };
      const build = (site) => {
        const moved = h('p.note', { role: 'status' });
        const again = h('div.buttons.reload-site', { hidden: true });
        const picker = h('div.menu', null, app.state.accounts.map((a) => {
          const on = a.pubkey === site.pinned;
          return h('button.option' + (on ? '.on' : ''), {
            'aria-pressed': String(on),
            onclick: async () => {
              if (on) return;
              await change('COASTER_MOVE_SITE', { pubkey: a.pubkey });
              await app.reload(); // it is the active account now
              box.querySelector('.moved').textContent = t('On {{host}}, switch to {{name}} or sign in with it. Some sites only need a reload.', { host, name: nameOf(a) });
              await offerReload();
            },
          }, ...who(a), on ? icon('check') : null);
        }));
        moved.classList.add('moved');
        return [
          h('h2.group', null, t('Signs as')), picker, moved, again,
          site.shared ? h('p.note', null, tSec('More than one account is signed in here, so Coaster asks each time.')) : null,
          ...site.accounts.map((a) => accountBlock(site, a, change)),
          h('h2.group', null, t('Site')),
          h('div.rows', null,
            toggle(tSec('Payment requests'), !site.invoicesOff, (on) => change('COASTER_SET_INVOICES_DISABLED', { disabled: !on }))),
          h('div.buttons', null, h('button.danger-btn', { onclick: async () => { try { await send('COASTER_FORGET_SITE', { host }); } catch (e) { UI.fault(e); return; } s.close(); UI.toast(t('{{host}} removed', { host })); } }, t('Forget this site'))),
          h('p.note', null, t('Forgetting it removes everything above. The site asks again next time.')),
        ].filter(Boolean);
      };
      const accountBlock = (site, a, change) => {
        const acct = person(app, a.pubkey);
        const levels = [['ask', tSec('Ask every time')], ['trusted', tSec('Trusted')], ['blocked', tSec('Blocked')]];
        if (a.level === 'readonly') levels.push(['readonly', levelName('readonly')]);
        const spend = a.budget ? h('div.row-link.plain', null, h('span.row-link-label', null,
          tSec('Pays without asking: {{left}} of {{total}} sats left today', { left: UI.num(a.budget.remainingSats), total: UI.num(a.budget.budgetSats) })),
        h('div.item-actions', null, UI.iconButton('close', tSec('Stop paying without asking'), () => change('COASTER_SET_BUDGET', { pubkey: a.pubkey, budgetSats: 0 }, tSec('Budget updated'))))) : null;
        return h('section.block.site-account', null,
          h('div.person-line', null, ...who(acct)),
          UI.choice(tSec('Requests from {{host}} as {{name}}', { host, name: nameOf(acct) }), levels, a.level, (level) => change('COASTER_SET_LEVEL', { pubkey: a.pubkey, level })),
          a.level === 'trusted' ? h('p.note', null, tSec('Signs without asking. Payments, secrets and larger deletions still ask.')) : null,
          a.grants.map((g) => h('div.row-link.plain', null,
            h('span.row-link-label', null, g.d != null
              ? tSec('Always signs “{{d}}” ({{kind}})', { d: g.d, kind: self.CoasterKinds.name(g.kind) })
              : tSec('Always signs: {{kind}}', { kind: self.CoasterKinds.name(g.kind) })),
            h('div.item-actions', null, UI.iconButton('close', tSec('Ask again for this'), () => change('COASTER_REMOVE_KIND_GRANT', { pubkey: a.pubkey, kind: g.kind, d: g.d }))))),
          spend,
          site.accounts.length > 1 ? UI.stack(h('button', { 'aria-label': t('Remove {{name}} from this site', { name: nameOf(acct) }), onclick: () => change('COASTER_REMOVE_SITE_ACCOUNT', { pubkey: a.pubkey }, t('{{name}} removed from {{host}}', { name: nameOf(acct), host })) }, t('Remove from this site'))) : null);
      };
      draw().catch((e) => box.replaceChildren(h('p.error', null, UI.errorText(e))));
      return box;
    }, { onClose: () => onChange && onChange(), mark });
  }

  // ---- activity ----
  function described(e) {
    const M = {
      getPublicKey: tSec('Signed in'), getRelays: tSec('Read your relay list'),
      'nip04.encrypt': tSec('Encrypted a message'), 'nip44.encrypt': tSec('Encrypted a message'),
      'nip04.decrypt': tSec('Decrypted a message'), 'nip44.decrypt': tSec('Decrypted a message'),
    };
    if (e.rejected) return tSec('Refused: not a valid event');
    if (e.method === 'webln.sendPayment' || e.method === 'sendPayment') return tSec('Paid {{amount}} sats', { amount: UI.num(e.amountSats) });
    if (e.method === 'signEvent') return tSec('Signed: {{kind}}', { kind: self.CoasterKinds.name(e.kind) });
    return M[e.method] || String(e.method || '');
  }
  const METHOD_ICONS = {
    getPublicKey: 'key', getRelays: 'wifi', 'nip04.encrypt': 'lock', 'nip44.encrypt': 'lock',
    'nip04.decrypt': 'unlock', 'nip44.decrypt': 'unlock', 'webln.sendPayment': 'zap', sendPayment: 'zap',
  };
  const iconFor = (e) => (e.rejected ? 'warn' : e.method === 'signEvent' ? self.CoasterKinds.icon(e.kind) : METHOD_ICONS[e.method] || 'feather');
  function ago(ts) {
    const s = Math.round((Date.now() - ts) / 1000);
    if (s < 60) return t('Just now');
    if (s < 3600) return I18N.fmtRelative(-Math.floor(s / 60), 'minute');
    if (s < 86400) return I18N.fmtRelative(-Math.floor(s / 3600), 'hour');
    if (s < 7 * 86400) return I18N.fmtRelative(-Math.floor(s / 86400), 'day');
    return I18N.fmtDate(new Date(ts), { month: 'short', day: 'numeric' });
  }
  // A time that stays true: every half minute while the panel is in view, and at once when it
  // comes back into view.
  const when = (ts) => { const el = h('span.when', null, ago(ts)); el.dataset.at = ts; return el; };
  const restamp = () => {
    if (document.visibilityState !== 'visible') return;
    for (const el of document.querySelectorAll('.when')) { const now = ago(Number(el.dataset.at)); if (el.textContent !== now) el.textContent = now; }
  };
  setInterval(restamp, 30000);
  document.addEventListener('visibilitychange', restamp);

  function activityTab(app) {
    const pubkey = app.state.activePubkey;
    const box = h('div');
    const PAGE = 50;
    const load = async (count) => {
      const list = await send('COASTER_GET_ACTIVITY', { pubkey });
      if (!list.length) { box.replaceChildren(h('div.empty', null, h('h2', null, t('Nothing yet')), h('p.note', null, t('What this account signs and pays shows here. The list stays on this device.')))); return; }
      box.replaceChildren(...[
        h('ul.list', null, list.slice(0, count).map((e) => h('li.item', null,
          h('div.item-main', null, icon(iconFor(e)), h('span.who', null, h('span.who-name', null, described(e)),
            h('span.who-sub', null, h('bdi', null, e.host), ' · ', when(e.ts)))),
          e.id ? h('div.item-actions', null, UI.copyIcon(self.NostrTools.nip19.noteEncode(e.id), t('Copy event ID'))) : null))),
        list.length > count ? h('div.buttons', null, h('button', { onclick: () => load(count + PAGE) }, t('Show more'))) : null,
        h('button.foot-btn', { onclick: () => clear() }, ...UI.footLabel('close', t('Clear activity'))),
      ].filter(Boolean));
    };
    const clear = () => sheet(t('Clear activity'), ({ close }) => [
      h('p', null, t('This erases the list for {{name}} on this device. Your posts and payments are not affected.', { name: nameOf(person(app, pubkey)) })),
      UI.form({
        fields: [], submit: t('Clear activity'), danger: true, cancel: close,
        action: async () => { await send('COASTER_CLEAR_ACTIVITY', { pubkey }); close(); await load(PAGE); UI.toast(t('Activity cleared')); },
      }),
    ], { card: t('Cancel') });
    load(PAGE).catch((e) => box.replaceChildren(h('p.error', null, UI.errorText(e))));
    return box;
  }

  self.PanelSites = { tab, here, activityTab, when };
})();
