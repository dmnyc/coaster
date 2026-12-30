# Coaster

![Coaster. What you love about Sidecar, only less of it.](brand/readme-banner.webp)

A simple multi-account Nostr signer with a Lightning wallet for each account, in your browser
sidebar. By [Sidecar](https://sidecar.top).

Coaster holds your keys, signs you in to Nostr web apps, and pays from the right wallet. It shows you
what will be signed or paid, and by whom, before it happens. It has no build step, and it will
always be small enough to fit on a floppy disk.

**[Chrome Web Store](https://chromewebstore.google.com/detail/lbfaanmaamnfiialikhbaibimefjcbae)** ·
**[Firefox Add-ons](https://addons.mozilla.org/firefox/addon/coaster-nostr-signer/)** ·
[Website](https://sidecar.top/coaster) · [Privacy](PRIVACY.md) · [Changes](CHANGELOG.md) ·
[Feedback](https://sidecar.top/coaster/feedback)

Works in Chrome, Brave, Edge and other Chromium browsers, and in Firefox 128 or later.

## Screenshots

<table>
  <tr>
    <td width="33%" valign="top"><img src="docs/screenshots/accounts.webp" alt="The Accounts tab: three accounts, the active one with its balance, Send and Receive"><br><sub>Your accounts, with the active one’s wallet</sub></td>
    <td width="33%" valign="top"><img src="docs/screenshots/approval.webp" alt="A card: jumble.social wants to sign a note as Ernest"><br><sub>What a site wants signed, and as whom</sub></td>
    <td width="33%" valign="top"><img src="docs/screenshots/wallet.webp" alt="The Wallet tab: balance, Send, Receive, Lightning address and recent transactions"><br><sub>A wallet for each account</sub></td>
  </tr>
  <tr>
    <td width="33%" valign="top"><img src="docs/screenshots/warning.webp" alt="A red warning: signing would drop Ernest’s follows from 212 to 1"><br><sub>A warning before a list is wiped</sub></td>
    <td width="33%" valign="top"><img src="docs/screenshots/payment.webp" alt="A card: jumble.social wants to send a Lightning payment of 2,100 sats"><br><sub>Who is paid, and an optional daily limit</sub></td>
    <td width="33%" valign="top"><img src="docs/screenshots/timer.webp" alt="The Accounts tab with a countdown at the foot of the panel"><br><sub>Signing for 30 minutes, with the time left</sub></td>
  </tr>
  <tr>
    <td width="33%" valign="top"><img src="docs/screenshots/site.webp" alt="A site’s page: which account it uses, and Ask every time, Trusted or Blocked"><br><sub>What each site may do</sub></td>
    <td width="33%" valign="top"><img src="docs/screenshots/address.webp" alt="A Lightning address with its QR code"><br><sub>Your Lightning address, as a QR code</sub></td>
    <td width="33%" valign="top"><img src="docs/screenshots/activity.webp" alt="The Activity tab: a zap request, a follow list and a sign-in"><br><sub>What was signed, and where</sub></td>
  </tr>
  <tr>
    <td width="33%" valign="top"><img src="docs/screenshots/backup.webp" alt="Back up private key asks for the PIN first"><br><sub>Key backup, behind your PIN</sub></td>
    <td width="33%" valign="top"><img src="docs/screenshots/settings.webp" alt="Settings: appearance, security and backup"><br><sub>Settings</sub></td>
    <td width="33%" valign="top"><img src="docs/screenshots/blackout.webp" alt="The Accounts tab in Blackout, in dark grays"><br><sub>Blackout, the darker look</sub></td>
  </tr>
</table>

## Features

**Accounts**

- As many as you like. Create one, or import an nsec, ncryptsec or hex key.
- Each site stays with the account it signed in with, even when you switch.
- When several accounts use one site, Coaster asks which one is posting. Pick one for that post, or keep
  signing as it for 30 minutes.
- Names and pictures from Nostr. Drag to reorder.

**Approvals**

- Each card names the site, the account and the kind of event, and can show the whole event.
- Ask every time, trust or block, one site at a time.
- Always sign one kind of event on a site, or sign everything for 30 minutes with a timer you can end.
  Payments and deletions still ask.
- Requests that arrive together share a card, and can be allowed at once.
- Encryption and decryption cards say who the message is with.

**Warnings**

- Before a site wipes your profile, follows, mutes or trust providers, or swaps in another account’s
  follow list.
- Before you publish or share a private key, recovery phrase, wallet connection or remote signer address.
- Before anything asks relays to delete all of your events.
- When an event carries a script that looks malicious.

**Wallet**

- A Lightning wallet for each account, over Nostr Wallet Connect. Coaster never holds your money.
- Send to an invoice or a Lightning address. Receive with an invoice or your own address, as text or a QR code.
- Transactions with the names, pictures and messages of the people behind zaps.
- Give a site an amount it may spend each day. Anything beyond it asks, and a large payment asks twice.
- “Pay with Coaster” when a site you are signed in to shows an invoice.
- Take the connection to another app, or back it up, encrypted, on your own relays.
- No wallet yet? Set one up with Rizful in about a minute.

**Backup and security**

- Keys and wallet connections are encrypted on your device with your PIN (PBKDF2, 600,000 rounds, and
  AES-GCM).
- Locks after a time you choose, or when the browser closes. After 21 wrong PINs in a row, it erases itself.
- One encrypted vault holds every account and wallet, and opens in Coaster and in
  [Sidecar](https://github.com/dmnyc/sidecar).
- Back up one key as text, a file, a QR code or a one-page PDF, plain or encrypted with a password.
- No servers, analytics, tracking or remote code.

**Look and language**

- Dimmed or Blackout, both dark.
- 21 languages, right-to-left ones included.

Posting, notifications, themes and everything else are in [Sidecar](https://sidecar.top).

## Nostr and Lightning support

| Standard | What Coaster does with it |
| --- | --- |
| [NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md) | Signs events, and reads profiles from relays |
| [NIP-04](https://github.com/nostr-protocol/nips/blob/master/04.md) | Encrypts and decrypts older messages for sites, and talks to your wallet |
| [NIP-07](https://github.com/nostr-protocol/nips/blob/master/07.md) | `window.nostr`: `getPublicKey`, `signEvent`, `getRelays`, `nip04` and `nip44` |
| [NIP-09](https://github.com/nostr-protocol/nips/blob/master/09.md) | Deletion requests have a warning of their own |
| [NIP-19](https://github.com/nostr-protocol/nips/blob/master/19.md) | npub, nsec and nevent |
| [NIP-42](https://github.com/nostr-protocol/nips/blob/master/42.md) | Signs relay logins for sites the account already uses, without a card |
| [NIP-44](https://github.com/nostr-protocol/nips/blob/master/44.md) | Encrypts and decrypts messages for sites, and encrypts the wallet backup |
| [NIP-47](https://github.com/nostr-protocol/nips/blob/master/47.md) | Nostr Wallet Connect |
| [NIP-49](https://github.com/nostr-protocol/nips/blob/master/49.md) | Imports and exports ncryptsec keys |
| [NIP-57](https://github.com/nostr-protocol/nips/blob/master/57.md) | Says who a zap is for before you pay, and names the people in your history |
| [NIP-62](https://github.com/nostr-protocol/nips/blob/master/62.md) | Requests to vanish are held until you confirm the warning |
| [NIP-65](https://github.com/nostr-protocol/nips/blob/master/65.md) | Uses each account’s own relay list |
| [NIP-78](https://github.com/nostr-protocol/nips/blob/master/78.md) | Keeps the encrypted wallet backup on your relays |
| [NIP-85](https://github.com/nostr-protocol/nips/blob/master/85.md) | Warns before your trust providers are wiped |
| [NIP-98](https://github.com/nostr-protocol/nips/blob/master/98.md) | Shows which address an HTTP login is for |
| [WebLN](https://www.webln.guide) | `window.webln`: `getInfo`, `getBalance`, `makeInvoice` and `sendPayment` |
| [BOLT 11](https://github.com/lightning/bolts/blob/master/11-payment-encoding.md) | Reads the amount and payee from an invoice |
| [LUD-03](https://github.com/lnurl/luds/blob/luds/03.md) | Takes withdraw links into your wallet |
| [LUD-16](https://github.com/lnurl/luds/blob/luds/16.md) | Pays Lightning addresses |

Coaster has names for nearly 100 kinds of event, and says so when it doesn’t recognize one. It signs in
the browser, and is not a remote signer (NIP-46).

## Try it from source

Chrome 116 or later: `chrome://extensions`, turn on Developer mode, Load unpacked, choose this
folder. Firefox 128 or later: `about:debugging#/runtime/this-firefox`, Load Temporary Add-on,
choose `manifest.json`. To have About show the commit, run `node scripts/stamp-version.mjs` first.

## Working on it

- `npm test` runs the tests, including the check that no shared module was edited here. The
  `*.browser.test.js` files run the real extension in Chrome for Testing and skip without it.
- `npm run package` writes the packages for both stores to `dist/`, and fails if one would not fit on a
  floppy disk. Only a clean checkout of the version’s tag gives packages for upload; see
  [REVIEWERS.md](REVIEWERS.md).
- `npm run compare-core -- ../sidecar origin/main` lists shared modules that differ from Sidecar’s.

`core-sources.json` lists every file shared with Sidecar and the commit it came from. Sidecar is the
source of truth: change a shared file there, then copy it here with
`node scripts/core.mjs update ../sidecar origin/main`.

| Where | What |
| --- | --- |
| `background.js` | The worker. Its first lines list the files it loads and what each does |
| `sidepanel.js`, `panel-*.js` | The panel and its tabs |
| `approval-card.js` | The one approval card, used by the panel and by the popup (`prompt.js`) |
| `help.js` | The guide, in a tab of its own |
| `ui.js`, `style.css` | What every page shares |
| `brand/README.md` | Name, mark, color, type and voice |

## License

MIT. Work by others is listed in [NOTICE](NOTICE).
