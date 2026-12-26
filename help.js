// The guide, in a tab of its own. Opened from the panel's header.
//
// A button or a setting is named by its own string, never typed out in a sentence, so the guide
// always says what the panel says, in every language.
(async function () {
  'use strict';
  const I18N = self.SidecarI18n;
  const { t, tSec, fill } = I18N;
  const { h, lockup, sidecarLogo, num, footLabel } = self.CoasterUI;
  const PIN_TRIES = 21; // MAX_UNLOCK_FAILS in lock.js
  await I18N.ready;
  I18N.applyDom();

  const named = {
    sites: t('Sites'), settings: t('Settings'), wallet: t('Wallet'),
    reload: t('Reload client window'), lightning: t('Use Coaster for Lightning'),
  };
  const words = (text) => fill(text, Object.fromEntries(Object.entries(named).map(([k, label]) => [k, h('strong', null, label)])));
  const p = (...texts) => h('p', null, ...texts.flatMap((text, i) => [i ? ' ' : null, ...words(text)]));
  // What something is called, and what it does.
  const list = (...pairs) => h('dl', null, pairs.map(([name, text]) => [h('dt', null, name), h('dd', null, ...words(text))]).flat());
  const away = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

  // The same words and sign as in the panel, as a button.
  const find = (page, text) => h('a.find', { href: 'https://sidecar.top/' + page, target: '_blank', rel: 'noopener noreferrer' }, ...footLabel('away', text));

  // The panel itself, in English for every language. The words beside it say the same, so it has no text of its own.
  const picture = (name, width, height) => h('img.picture', { src: `pictures/${name}.webp`, alt: '', width, height });

  const SECTIONS = [
    ['sign-in', t('Signing in to a site'),
      p(t('Open a Nostr app and sign in with a browser extension. Coaster shows a card, and nothing is shared until you allow it.')),
      p(t('The site gets your public key and whatever you approve. Your private key stays in Coaster.')),
      find('apps', t('Find Nostr apps'))],
    ['requests', t('Answering a request'), picture('approval', 336, 488),
      p(t('Each card says which site is asking, which account it is for, and what it wants.')),
      p(t('A warning means it could erase something or give a secret away. If you did not expect it, reject it.')),
      h('h3', null, t('Being asked less')),
      list(
        [t('Trust this site'), tSec('Signs without asking. Payments, secrets and larger deletions still ask.')],
        [t('Always sign'), t('Stops asking about one kind of event on that site. It is offered once you have signed a few.')],
        [t('Sign for 30 min'), t('Signs without asking until the timer at the foot of the panel runs out. You can end it early. Payments and deletions still ask.')]),
      p(t('To change your mind, open {{sites}} and pick the site.'))],
    ['accounts', t('More than one account'), picture('accounts', 360, 400),
      p(t('Each site stays with the account it signed in with.')),
      p(t('To use another account there, switch at the top of the panel, then press {{reload}}. If the site still shows the old one, switch accounts there or sign in with the new one.')),
      p(t('Names and pictures come from Nostr. To change them, edit your profile in any Nostr app.')),
      p(t('Drag an account to move it up or down the list.'))],
    ['backup', t('Backing up'),
      p(t('Your keys are only in this browser. Without a backup, losing it means losing your accounts.')),
      list(
        [t('Back up private key'), t('One account, as text, a file, or a QR code for signing in on a phone. It is behind the … beside the account.')],
        [t('Export a vault'), t('Every account and wallet in one encrypted file, for Coaster or Sidecar. It is in {{settings}}.')]),
      p(t('Nobody can reset your PIN. After {{count}} wrong tries in a row, Coaster erases itself, and only a backup brings your accounts back.', { count: num(PIN_TRIES) }))],
    ['wallet', t('Wallet'), picture('wallet', 360, 545),
      p(t('Each account can have its own Lightning wallet. Coaster never holds your money. It connects to a wallet you have, over Nostr Wallet Connect.')),
      p(t('Paste the connection from your wallet in the {{wallet}} tab.'), tSec('It can spend from your wallet, so set a limit on it there.')),
      p(t('Every payment asks first, unless you give a site a daily limit on the payment card.')),
      h('h3', null, t('Manage wallet')),
      list(
        [t('Back up'), t('Keeps the connection on the account’s relays, encrypted.')],
        [t('Export wallet connection'), t('Takes the connection to another app.')],
        [t('Disconnect wallet'), tSec('Coaster forgets the connection. To end it for good, delete it in your wallet too.')]),
      find('wallets', t('Find a wallet'))],
    ['trouble', t('If something goes wrong'),
      list(
        [t('A site does not see Coaster'), t('Reload the page. If another signer extension is on, turn one of them off.')],
        [t('A site asks another extension to pay'), t('Turn on {{lightning}} in {{settings}}.')],
        [t('A name, picture or balance is missing'), t('A relay may be slow or down. Wait a moment, then open the panel again.')])],
  ];

  document.title = t('How Coaster works');
  document.querySelector('main').append(
    lockup(),
    h('h1', null, t('How Coaster works')),
    h('nav', { 'aria-label': t('Contents') }, SECTIONS.map(([id, title]) => h('a', { href: '#' + id }, title))),
    ...SECTIONS.map(([id, title, ...body]) => h('section', { id }, h('h2', null, title), ...body)),
    h('footer', null,
      h('p', null, t('Still stuck?'), ' ', away('https://sidecar.top/coaster/feedback', t('Support'))),
      h('p', null, t('Want the works?'), ' ', away('https://sidecar.top', t('Get Sidecar'))),
      h('div.family', null, lockup(), h('span.divider'), sidecarLogo())));
  // The page is written here, so an address naming a section has nothing to go to until now.
  const at = document.getElementById(location.hash.slice(1));
  if (at) at.scrollIntoView();
})();
