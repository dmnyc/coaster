// Coaster's worker: loads the modules, then decides who may ask for what.
//
//   core.js      short names for the shared modules, and the default settings
//   queue.js     one approval on screen at a time
//   sites.js     which account a site uses, and what it may do
//   rpc.js       window.nostr
//   payments.js  window.webln, and the one path money leaves by
//   page-pay.js  “Pay with Coaster”, for an invoice a page is showing
//   wallet.js    the panel's own wallet: balance, history, send, receive
//   lock.js      the PIN, the idle timer, the auto-sign badge
//   control.js   everything the panel and the approval popup ask for
//
// Chrome runs this file as a service worker and loads the rest with importScripts. Firefox
// runs it as an event page, with the same files listed in the manifest in the same order.
// Both stop after about 30 idle seconds, so nothing here may live only in memory unless
// losing it is safe. Decrypted keys are the exception on purpose: see keystore.js.
//
// A page is told about errors in English, whatever the interface language: apps match on them.

if (typeof importScripts === 'function') {
  importScripts('i18n.js', 'private-host.js', 'nostr-tools.js', 'ws-guard.js', 'crypto.js', 'keystore.js',
    'permissions.js', 'signer.js', 'wallet-budgets.js', 'nwc-client.js', 'lnurl-withdraw.js', 'seed-words.js', 'signing-policy.js', 'relax-grants.js',
    'kind-grants.js', 'replaceable-baseline.js', 'zap-requests.js', 'relay-policy.js', 'vault.js',
    'names.js', 'core.js', 'sites.js', 'queue.js', 'rpc.js', 'payments.js', 'page-pay.js', 'wallet.js', 'lock.js', 'control.js');
}

// ---- opening the panel ----
chrome.runtime.onInstalled.addListener((details) => {
  if (chrome.sidePanel) chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') });
  // An update locks the keystore without a word, so the lock screen and the PIN field on a card
  // say so until the next unlock (whyLocked in ui.js). Going back to an older build is not news.
  const version = chrome.runtime.getManifest().version;
  // The panel's card about the new version (news in sidepanel.js) stays until it is answered.
  if (details.reason === 'update' && isNewer(version, details.previousVersion)) sset({ [UPDATED_KEY]: version, versionCard: { to: version, from: details.previousVersion || null } });
});
chrome.action.onClicked.addListener((tab) => {
  if (chrome.sidePanel) chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  else if (typeof browser !== 'undefined' && browser.sidebarAction) browser.sidebarAction.toggle();
});

// The page the browser opens when Coaster is removed. A bare address: no version, no ID, nothing
// about the person or the browser. Set at every start, as the browser may forget it.
try {
  const set = chrome.runtime.setUninstallURL && chrome.runtime.setUninstallURL('https://sidecar.top/coaster/uninstall');
  if (set && set.catch) set.catch(() => {});
} catch (_) { /* nothing depends on it */ }

// An update cuts the relay script in every open tab off from the extension, and the browser
// does not put a new one in. Once per start of the extension, find the tabs with no live copy
// and give them one, so signing keeps working without a reload.
const RECONNECT_MARKER = 'contentScriptsReconnected';
async function reconnectOpenTabs() {
  if (!chrome.scripting) return;
  if ((await sgetSession(RECONNECT_MARKER))[RECONNECT_MARKER]) return;
  await ssetSession({ [RECONNECT_MARKER]: true });
  const tabs = await chrome.tabs.query({ url: 'https://*/*', status: 'complete', discarded: false });
  await Promise.all(tabs.map(async (tab) => {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'COASTER_PING' });
    } catch (_) {
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js', 'pay-card.js', 'page-lights.js'] });
      } catch (_) { /* a page the browser does not let extensions touch */ }
    }
  }));
}
reconnectOpenTabs().catch(() => {});

// ---- who may ask for what ----
// A page cannot reach this listener: it has no externally_connectable entry, and our relay
// script only forwards the types below. Everything else holds keys, money or decisions, so it
// also has to come from one of our own pages, judged by the sender's address and never by
// anything the message says.
const FROM_PAGES = new Set(['COASTER_NOSTR_RPC', 'COASTER_WEBLN_RPC', 'COASTER_GET_PAGE_SETTINGS', 'COASTER_OTHER_SIGNER',
  'COASTER_PAY_OFFER', 'COASTER_PAY_PAGE_INVOICE', 'COASTER_HIDE_PAY_CARD']);

function isExtensionPage(sender) {
  const root = chrome.runtime.getURL('/');
  if (!sender) return false;
  // Our pages are never framed. One inside a web page's tab is not ours to trust.
  if (typeof sender.frameId === 'number' && sender.frameId !== 0) return false;
  return (typeof sender.url === 'string' && sender.url.startsWith(root)) ||
    (typeof sender.origin === 'string' && sender.origin + '/' === root);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) { sendResponse({ ok: false, error: 'Invalid message' }); return false; }
  if (message.type === 'COASTER_EVENT') return false; // a broadcast, not a request

  if (FROM_PAGES.has(message.type)) return fromPage(message, sender, sendResponse);
  if (!isExtensionPage(sender)) {
    sendResponse({ ok: false, error: 'Not allowed from this context' });
    return false;
  }
  handleControl(message, sendResponse);
  return true;
});

function fromPage(message, sender, sendResponse) {
  // The site is the sender's own address. The message carries one too, and it is ignored: a
  // page that could name its site could borrow another site's permissions.
  let url = null;
  try { url = new URL((sender && sender.url) || ''); } catch (_) {}
  const host = SidecarPrivateHost.siteKey((sender && sender.url) || '');
  // A sandboxed page has the address of its site and none of its standing. Hosts serve strangers'
  // uploads that way.
  if (sender && sender.origin === 'null') { sendResponse({ ok: false, error: 'Coaster does not work in a sandboxed page' }); return false; }

  if (message.type === 'COASTER_GET_PAGE_SETTINGS') {
    sget('sidecar_settings').then(({ sidecar_settings: s }) =>
      sendResponse({ ok: true, result: { weblnTakeover: !!s && s.weblnTakeover === true } }));
    return true;
  }
  if (message.type === 'COASTER_OTHER_SIGNER') {
    // Shown as a notice in the panel and nothing more, since a page could make it up.
    sget('coaster_other_signer').then(async ({ coaster_other_signer: seen }) => {
      if (host && !seen) await sset({ coaster_other_signer: { host, dismissed: false } });
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message.type === 'COASTER_PAY_OFFER') {
    // With no invoice, only whether this site is one to look for them on.
    (message.invoice ? self.CoasterPagePay.offer(host, message.invoice) : self.CoasterPagePay.watch(host))
      .then((result) => sendResponse({ ok: true, result }), () => sendResponse({ ok: false }));
    return true;
  }
  if (message.type === 'COASTER_HIDE_PAY_CARD') { // it can only be turned off from here, never on
    handleControl({ type: 'COASTER_SET_SETTINGS', settings: { payCard: false } }, sendResponse);
    return true;
  }

  const tab = sender && sender.tab;
  const origin = {
    tabId: tab && tab.id != null ? tab.id : null,
    // In front in its window, and its page visible. A page that faked the second would only
    // get the prompt it gets anyway.
    inView: !!(tab && tab.active) && message.visible === true,
    pageOrigin: url && url.origin !== 'null' ? url.origin : '',
  };
  const windowId = tab && tab.windowId != null ? tab.windowId : undefined;
  if (message.type === 'COASTER_PAY_PAGE_INVOICE') {
    self.CoasterPagePay.pay(host, message.invoice, origin.tabId, windowId, origin); // it reports to the tab
    sendResponse({ ok: true });
    return false;
  }
  const handle = message.type === 'COASTER_NOSTR_RPC' ? handleNostrRpc : handleWeblnRpc;
  handle(message.method, message.params, host, sendResponse, windowId, origin);
  return true;
}
