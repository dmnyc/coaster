# Coaster Privacy Policy

_Last updated: 2027-01-01_

Coaster is a browser extension by Sidecar. It holds your Nostr keys, signs for the sites you
allow (NIP-07), and connects a Lightning wallet to each account (Nostr Wallet Connect).

## The short version

- Coaster has **no servers**. Nothing you do in it is sent to its developer.
- Your **private keys never leave your device** unless you export them yourself. They are
  encrypted, and unlocked with your PIN.
- There are **no analytics and no tracking**.
- Coaster contacts Nostr relays, your own wallet, and the few services listed below.

## What is stored on your device

Everything is kept in the browser’s own extension storage.

- **Keys and wallet connections**, encrypted with your PIN (PBKDF2 and AES-GCM). While Coaster is
  unlocked, what is needed to open them is held in memory, and cleared when it locks.
- **Account names, pictures’ addresses and relay lists**, copied from public Nostr profiles.
- **Sites**: which account each one uses, what it may do without asking, and any daily amount it
  may spend.
- **Your lists, as counts**: how many people you follow and mute, how many trust providers you
  have, and which profile fields are filled in. Coaster uses them to warn you before a site wipes
  one. The lists themselves are not kept.
- **Activity**: the last 200 things signed or paid. For each, the time, the site, the account and
  the kind of event or the amount. You can clear it.
- **Settings and relays.**

Some of this, such as public keys, site names and activity, is not encrypted. If you forget your
PIN, nobody can recover your keys. Keep a backup.

## What is sent, and to whom

- **Nostr relays.** To find an account’s name, picture and relay list, Coaster asks relays for
  public records by public key. To name the people behind zaps you send or receive, it does the same with
  their keys, and with its creator’s for the name in About. It asks the relays in your settings, the ones on the account’s own list, and four
  public indexes: purplepag.es, profiles.nostr1.com, user.kindpag.es and indexer.coracle.social.
  Until you change them, the relays in your settings are relay.primal.net, relay.ditto.pub,
  relay.nostr.net, nostr.data.haus and relay.nos.social.
- **Wallet backup.** Only if you choose it. Your wallet connection is encrypted to your own key
  and saved on your account’s relays. You can delete it from Coaster; a relay may keep a copy.
- **Your wallet.** Balances, payments and invoices go through the relay named in the connection
  you paste, encrypted between Coaster and your wallet. Coaster never holds your money.
- **Lightning addresses.** When you pay one, Coaster asks that address’s server for an invoice,
  and tells it the amount.
- **Withdraw links.** When you paste one and press Continue, Coaster asks the service it names what it
  pays. If you take it, Coaster sends that service an invoice from your wallet, and nothing else about you.
- **Rizful.** Only if you use its quick start. Coaster sends rizful.com the one-time code you
  enter and the account’s public key, and receives a wallet connection.
- **Pictures.** Profile pictures load from the addresses people put in their profiles, and a
  site’s icon from the address that site gives your browser. Those hosts see your IP address.
  Pictures of people who zap you can be turned off in Settings.
- **Sites you sign in to.** They get your public key, your relay list, and the signatures, messages
  and payments you allow. They never get your private key.
- **Removing Coaster.** Your browser opens sidecar.top/coaster/uninstall. The address carries
  nothing about you, and nothing is sent unless you fill in the form.

A relay or server you contact sees your IP address, as with any website.

## How it is used

Only to do what you ask of Coaster: sign, pay, and show your accounts and sites. It is never sold,
and never used for ads, profiling or credit checks. Coaster’s use of your data complies with the
Chrome Web Store User Data Policy, including its Limited Use requirements.

## This website

The forms at sidecar.top/coaster/feedback and sidecar.top/coaster/uninstall send what you write to
the maintainer by email, delivered by Resend (resend.com), which keeps a copy for a time. It goes to
no one else. Email and npub are optional, and used only to reply. A cookie holds the spam check’s
answer until you close the browser. To stop floods, the server counts messages per network address,
stored scrambled, for an hour.

## Permissions

- **Storage**: keeps your encrypted keys, settings and activity.
- **Side panel**: shows Coaster (Chrome).
- **Alarms** and **Idle**: lock Coaster after you have been away. It learns only whether the
  computer is active, idle or locked.
- **Scripting**: reconnects tabs that were already open when Coaster updated, using its own
  bundled script.
- **Access to all sites**: any site can be a Nostr app, so the signer has to be offered on each.
  Coaster answers when a site asks. On a site you are signed in to, it also looks for a Lightning
  invoice the page is showing, so it can offer to pay it. That happens on your device, nothing on
  the page is collected, and you can turn it off in Settings.

## Remote code

None. Everything Coaster runs is in the package.

## Changes and contact

Changes to this policy are posted here with a new date. Questions: sidecar.top/coaster/feedback.
