// The relay between a page and the worker. It passes window.nostr and window.webln requests on
// and posts the answers back, and does nothing else on the page.
(function () {
  'use strict';

  // An update, a disable or a repair of the extension cuts this script off from it, and it
  // stays in the page still hearing every request. The worker then puts a fresh copy into
  // open tabs (reconnectOpenTabs), and a cut-off copy leaves requests to that one.
  // `rt` is captured, not looked up: whether two copies share a global is up to the browser.
  const rt = chrome.runtime;
  function connected() {
    try { return !!(rt && rt.id); } catch (_) { return false; }
  }
  try {
    if (typeof window.__coasterAlive === 'function' && window.__coasterAlive()) return;
  } catch (_) {}
  window.__coasterAlive = connected;

  const UPDATED = 'Coaster was updated — reload this page to reconnect.';
  const TIMEOUT_MS = 180000; // a little longer than an approval may wait (REQUEST_TTL)
  const HANDOFF_MS = 2000;
  const TYPES = { nostr: 'COASTER_NOSTR_RPC', webln: 'COASTER_WEBLN_RPC' };

  const post = (d) => window.postMessage({ ext: 'coaster', ...d }, '*');
  const handoffs = new Map(); // requests left to a fresh copy: id -> timer

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const d = event.data;
    if (!d || d.ext !== 'coaster') return;

    if (d.kind === 'taken' || d.kind === 'response') {
      clearTimeout(handoffs.get(d.id));
      handoffs.delete(d.id);
      return;
    }
    if (d.kind === 'other-signer') {
      if (connected()) ask({ type: 'COASTER_OTHER_SIGNER' });
      return;
    }
    const type = Object.prototype.hasOwnProperty.call(TYPES, d.scope) ? TYPES[d.scope] : null;
    if (d.kind !== 'request' || !type) return;

    if (!connected()) {
      // If no fresh copy takes it, the page still gets an answer, with the one thing that helps.
      if (!handoffs.has(d.id)) {
        handoffs.set(d.id, setTimeout(() => {
          handoffs.delete(d.id);
          post({ scope: d.scope, kind: 'response', id: d.id, response: { ok: false, error: UPDATED } });
        }, HANDOFF_MS));
      }
      return;
    }
    post({ kind: 'taken', id: d.id });
    forward(type, d);
  });

  // Answers the page exactly once, whatever happens to the worker.
  function forward(type, d) {
    let done = false;
    const reply = (response) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      post({ scope: d.scope, kind: 'response', id: d.id, response });
    };
    const money = d.scope === 'webln' && /^(send|keysend|lnurl)/i.test(String(d.method));
    const timer = setTimeout(() => reply({ ok: false, error: money
      ? 'Coaster did not respond in time. The payment may still have gone through. Check your wallet before trying again.'
      : 'Coaster did not respond (timed out). Try again.' }), TIMEOUT_MS);
    const message = { type, method: d.method, params: d.params, visible: document.visibilityState === 'visible' };

    // Retried once, and only when Chrome says the message was never delivered. "Port closed"
    // means the worker had it and may already have signed or paid, so sending it again could
    // post twice or pay twice.
    const send = (retry) => {
      try {
        rt.sendMessage(message, (response) => {
          let err = null;
          try { err = rt.lastError; } catch (_) { reply({ ok: false, error: UPDATED }); return; }
          if (!err) { reply(response); return; }
          const why = err.message || '';
          if (/receiving end does not exist|could not establish connection/i.test(why)) {
            if (retry) setTimeout(() => send(false), 150);
            else reply({ ok: false, error: "Coaster didn't respond. Make sure it's enabled, then try again." });
          } else if (/message (port|channel) closed/i.test(why)) {
            reply({ ok: false, error: 'Coaster lost the connection while handling this. Check whether it went through before retrying.' });
          } else reply({ ok: false, error: /context invalidated/i.test(why) ? UPDATED : why || 'Coaster request failed.' });
        });
      } catch (e) {
        reply({ ok: false, error: connected() ? 'Coaster request failed: ' + ((e && e.message) || e) : UPDATED });
      }
    };
    send(true);
  }

  function ask(message, then) {
    try {
      rt.sendMessage(message, (r) => { if (!rt.lastError && then) then(r); });
    } catch (_) {}
  }
  const configure = (s) => post({ kind: 'config', weblnTakeover: !!s && s.weblnTakeover === true });

  rt.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'COASTER_PING') { sendResponse(true); return; }
    if (msg && msg.type === 'COASTER_EVENT' && msg.event === 'settings') configure(msg);
  });
  ask({ type: 'COASTER_GET_PAGE_SETTINGS' }, (r) => { if (r && r.ok) configure(r.result); });
})();
