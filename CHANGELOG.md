# Changelog

## [Unreleased]

- **Clearer advice for changing account on a site.** Switch to it there or sign in with it, with a
  button to reload the site when it is in front. Picking an account on a site’s page now makes it
  the active one, so the site can’t come back as the old one.
- **Several accounts on the same site.** If the site doesn’t say who is posting, Coaster asks. Pick an
  account for that post, or keep signing as one for 30 minutes. (Here since 1.0.0.)
- **Zap effects.** The soft lights for a payment you receive now show when you send one too, and over the
  page when a site’s payment goes out. Turn them off in Settings. Blackout has none.
- **About** shows its creator’s current name, the Bitcoin block Coaster was started at, and the commit
  it was built from.
- **Coaster says why it’s locked** after an update, or after your browser closed with auto-lock on
  Never: on the lock screen, and beside the PIN on an approval. (As in Sidecar.)
- **A card after each update** says which version you have and links to what’s new. (As in Sidecar.)
- **Allow all on encrypted messages says who each one goes to.**
- **The account you pick on a card stays picked** when another request joins it.
- **Coaster says when it can’t see websites,** with a button to grant access. (Firefox lets you decline.)
- **The lists of apps and wallets open in Coaster’s look and your language.**
- **Starting with Rizful says you need an email address.**

## [1.0.0] - 2026-12-23

The first version.

- Several accounts: import an nsec, ncryptsec or hex key, or create one. Each site stays with the
  account it signed in with.
- Approval cards that show what will be signed or paid, and by whom. Ask every time, trust or block
  a site, or let it sign for 30 minutes.
- A Lightning wallet for each account over Nostr Wallet Connect: send, receive, history, zaps with
  names, and daily amounts a site may spend without asking. Its connection can be taken to another
  app.
- “Pay with Coaster”, when a site you are signed in to shows a Lightning invoice.
- A warning before a site erases your follow list or other important profile data.
- Encrypted vaults that open in Coaster and in Sidecar, and an encrypted wallet backup on your own
  relays.
- A short guide, behind the “i” at the top of the panel.
- Two looks, Dimmed and Blackout, and 21 languages.
