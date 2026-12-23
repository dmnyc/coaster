// Paying an invoice a page is showing: the worker's half of pay-card.js, which finds the invoice
// and draws the card.
//
// The card is only the question “with Coaster?”. The payment then takes the one path every site's
// payment takes (payInvoiceCore): the approval card, or the site's budget if there is one.
(function () {
  'use strict';
  const I18N = self.SidecarI18n;
  const { t, tSec } = I18N;
  const paying = new Set(); // invoices from cards, until each is settled

  const clean = (invoice) => String(invoice || '').replace(/^lightning:/i, '').trim().toLowerCase();

  // The account that would pay on this site, or '' where no card belongs: not signed in here, no
  // wallet, blocked, payments off, or the card itself turned off.
  async function payer(host) {
    const settings = (await sget('sidecar_settings')).sidecar_settings || {};
    const pubkey = host && settings.payCard !== false && await getSiteAccount(host);
    if (!pubkey || !(await KS.hasAccount(pubkey)) || !(await KS.hasNwc(pubkey))) return '';
    if ((await PERMS.getLevel(pubkey, host)) === 'blocked' || await isInvoicesDisabled(host)) return '';
    return pubkey;
  }

  // Whether to look for invoices at all. A site signed in without a wallet counts: one may be
  // connected while the page is open.
  async function watch(host) {
    const { payCard } = (await sget('sidecar_settings')).sidecar_settings || {};
    return !!host && payCard !== false && !!(await getSiteAccount(host));
  }

  // What the card says, or null for no card. In Coaster's own language: the page cannot read
  // into the card (a closed shadow root), so it learns nothing from it.
  async function offer(host, raw) {
    if (!(await payer(host))) return null;
    const invoice = clean(raw);
    const sats = /^ln(bc|tb)[0-9]/.test(invoice) ? invoiceSats(invoice) : null;
    const ends = invoiceExpiresAt(invoice);
    if (!(sats >= 1) || sats > MAX_PAY_SATS || (ends != null && ends * 1000 <= Date.now())) return null;
    await I18N.ready;
    const amount = I18N.fmtNum(sats);
    const { appearance } = (await sget('sidecar_settings')).sidecar_settings || {};
    return {
      amount,
      memo: bolt11Description(invoice).slice(0, 200),
      dir: I18N.dir,
      mode: appearance === 'blackout' ? 'blackout' : 'dimmed',
      words: {
        ask: tSec('Request to pay'),
        total: tSec('{{amount}} sats', { amount }),
        where: t('found on {{host}}', { host: host.replace(/^www\./, '') }),
        pay: tSec('Pay with Coaster'),
        no: t('Not now'),
        never: t('Don’t show this prompt again'),
        confirm: tSec('Confirm in Coaster'),
        waiting: tSec('Approve it in Coaster to send it. Nothing has left your wallet yet.'),
        again: t('Try again'),
        close: t('Close'),
        sending: tSec('Sending {{amount}} sats', { amount }),
        paid: tSec('Paid {{amount}} sats', { amount }),
      },
    };
  }

  // Why it did not go through, and whether pressing again is safe: never after a request the
  // wallet may have acted on without our hearing.
  function failure(e, sent) {
    const why = String((e && e.message) || '');
    if (why === 'This invoice has expired.') return { text: t('This invoice has expired.') };
    if (why === 'This invoice has already been paid.') return { text: t('This invoice has already been paid.') };
    if (e && e.walletDenied) return { text: why.slice(0, 200), again: true };
    if (sent && !(e && e.relayDown)) return { text: tSec('No answer from the wallet. The payment may have gone through, so check its history before you try again.') };
    return { text: tSec('Payment failed. Please try again.'), again: true };
  }

  async function pay(host, raw, tabId, windowId, origin) {
    const invoice = clean(raw);
    if (paying.has(invoice)) return;
    paying.add(invoice);
    const tell = (step, more) => {
      if (tabId != null) chrome.tabs.sendMessage(tabId, { type: 'COASTER_EVENT', event: 'pagePay', invoice, step, ...more }, () => void chrome.runtime.lastError);
    };
    let sent = false;
    let refused = false;
    try {
      await KS.ensureLoaded();
      const pubkey = await payer(host);
      if (!pubkey) throw new Error('This site cannot be paid from Coaster');
      const { preimage } = await payInvoiceCore(invoice, host, pubkey, '', windowId, {
        origin,
        onRefused: () => { refused = true; },
        onSending: () => { sent = true; tell('sending'); },
      });
      tell('paid', { preimage });
    } catch (e) {
      await I18N.ready;
      if (refused) tell('refused');
      else tell('failed', failure(e, sent));
    } finally { paying.delete(invoice); }
  }

  self.CoasterPagePay = { watch, offer, pay };
})();
