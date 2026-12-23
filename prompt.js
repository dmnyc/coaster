// The approval popup: one request, for when the panel is not open in the asking window.
// The worker opens it, moves it on to the next request, and closes it.
(function () {
  'use strict';
  const I18N = self.SidecarI18n;
  const { t } = I18N;
  const { h, send, applyMode, lockup } = self.CoasterUI;
  const id = new URLSearchParams(location.search).get('id');
  const root = document.getElementById('root');
  let card = null;

  async function start() {
    await I18N.ready;
    I18N.applyDom();
    send('COASTER_GET_SETTINGS').then(applyMode).catch(() => {});
    let data;
    try {
      data = await send('COASTER_GET_PROMPT_DATA', { id });
    } catch (_) {
      root.replaceChildren(h('div.card', null,
        h('div.card-body', null, lockup(), h('p', null, t('This request has expired.'))),
        h('div.card-foot', null, h('div.buttons', null, h('button', { onclick: () => window.close() }, t('Close'))))));
      return;
    }
    card = self.ApprovalCard.draw(root, { ids: [id], data, members: [] });
  }

  // Coaster can lock while this waits. The worker decides whether this request now needs the
  // PIN: showing an npub does not.
  chrome.runtime.onMessage.addListener((m) => {
    if (!m || m.type !== 'COASTER_EVENT' || m.event !== 'locked' || !card) return;
    send('COASTER_GET_PROMPT_DATA', { id }).then((d) => { if (d.needUnlock) card.needPin(); }).catch(() => {});
  });
  start();
})();
