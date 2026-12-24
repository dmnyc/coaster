// window.nostr (NIP-07) and window.webln, defined in the page itself.
//
// Each call is posted to content.js, which passes it to the worker, and resolves when the
// answer comes back. This half runs in the page and is not a trust boundary: the worker checks
// everything it is sent.
(function () {
  'use strict';

  const hadSigner = !!window.nostr;
  let count = 0;
  const pending = new Map();

  function call(scope, method, params) {
    return new Promise((resolve, reject) => {
      const id = scope[0] + ++count;
      pending.set(id, { resolve, reject });
      window.postMessage({ ext: 'coaster', scope, kind: 'request', id, method, params }, '*');
    });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const d = event.data;
    if (!d || d.ext !== 'coaster') return;
    if (d.kind === 'config') { setTakeover(d.weblnTakeover === true); return; }
    if (d.kind === 'settled') { settled(d); return; }
    if (d.kind !== 'response') return;
    const p = pending.get(d.id);
    if (!p) return;
    pending.delete(d.id);
    const r = d.response;
    if (r && r.ok) p.resolve(r.result);
    else p.reject(new Error((r && r.error) || 'Coaster request failed'));
  });

  // An invoice paid from Coaster's own card. Bitcoin Connect hears only of payments its own
  // connectors make, so its window would wait forever: do what its setPaid() does. These are its
  // internals. If they change, the window waits as it would have. Only the invoice it is showing
  // counts, and nothing here is beyond what any script on the page could do.
  function settled(d) {
    try {
      const el = document.querySelector('bc-payment');
      const shown = ((el && el.getAttribute('invoice')) || '').toLowerCase();
      if (!shown || shown !== String(d.invoice || '').toLowerCase()) return;
      el.setAttribute('paid', 'paid');
      el.dispatchEvent(new CustomEvent('bc:onpaid', { bubbles: true, composed: true, detail: { preimage: String(d.preimage || '') } }));
    } catch (_) {}
  }

  // Writable and configurable, as other signers leave it: login libraries assign their own
  // window.nostr over the extension's, in strict mode, where a locked property throws.
  function define(name, value) {
    try {
      Object.defineProperty(window, name, { value, configurable: true, writable: true, enumerable: true });
      return true;
    } catch (_) { return false; } // another extension locked it: stay out
  }

  const nostr = {
    getPublicKey: () => call('nostr', 'getPublicKey'),
    signEvent: (event) => call('nostr', 'signEvent', { event }),
    getRelays: () => call('nostr', 'getRelays'),
    nip04: {
      encrypt: (pubkey, plaintext) => call('nostr', 'nip04.encrypt', { pubkey, plaintext }),
      decrypt: (pubkey, ciphertext) => call('nostr', 'nip04.decrypt', { pubkey, ciphertext }),
    },
    nip44: {
      encrypt: (pubkey, plaintext) => call('nostr', 'nip44.encrypt', { pubkey, plaintext }),
      decrypt: (pubkey, ciphertext) => call('nostr', 'nip44.decrypt', { pubkey, ciphertext }),
    },
  };
  // Lets a site name Coaster at sign-in, even when another wallet holds window.webln.
  Object.defineProperty(nostr, 'isCoaster', { value: true });
  define('nostr', nostr);

  // Two signers in one browser: which one a site gets is not dependable, so the panel says so.
  if (hadSigner) window.postMessage({ ext: 'coaster', kind: 'other-signer' }, '*');

  // ---- window.webln ----
  let enabled = false;
  const ensure = () => (enabled ? Promise.resolve() : webln.enable());
  const unsupported = (name) => () => Promise.reject(new Error(name + ' is not supported by Coaster'));
  // makeInvoice takes a number, a string, or an options object.
  function invoiceArgs(args) {
    if (args == null) return {};
    if (typeof args !== 'object') return { amount: args };
    return { amount: args.amount != null ? args.amount : args.defaultAmount, memo: args.defaultMemo || args.memo };
  }
  const webln = {
    enable: async () => {
      const r = await call('webln', 'enable');
      enabled = !!(r && r.enabled !== false);
      return r || { enabled };
    },
    isEnabled: async () => {
      if (enabled) return true;
      try { enabled = !!((await call('webln', 'isEnabled')) || {}).enabled; } catch (_) {}
      return enabled;
    },
    getInfo: () => ensure().then(() => call('webln', 'getInfo')),
    getBalance: () => ensure().then(() => call('webln', 'getBalance')),
    makeInvoice: (args) => ensure().then(() => call('webln', 'makeInvoice', invoiceArgs(args))),
    sendPayment: (paymentRequest) => ensure().then(() => call('webln', 'sendPayment', { paymentRequest })),
    keysend: unsupported('keysend'),
    signMessage: unsupported('signMessage'),
    verifyMessage: unsupported('verifyMessage'),
    request: unsupported('webln.request'),
    // Clients call on() right after enabling. Nothing is ever emitted, but a missing method
    // would throw in the page.
    on: () => webln,
    off: () => webln,
  };
  Object.defineProperty(webln, 'isCoaster', { value: true });

  // The event tells a page that looked for a wallet before this ran to look again.
  const announce = () => { try { window.dispatchEvent(new Event('webln:ready')); } catch (_) {} };

  // Another wallet may already hold window.webln. Coaster leaves it there unless the person
  // turned on "Use Coaster for Lightning" in Settings, and gives it back if they turn it off.
  const other = window.webln || null;
  let holding = false;
  if (!other) { if (define('webln', webln)) announce(); }
  function setTakeover(on) {
    if (!other || on === holding) return;
    if (define('webln', on ? webln : other)) { holding = on; announce(); }
  }
})();
