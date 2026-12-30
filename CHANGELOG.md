# Changelog

## [1.2.2] - 2026-12-30

- **A calm card for secrets in your messages.** Apps open your messages when you sign in, and some hold a
  wallet connection or a key. Coaster still asks before a site reads one, without the red warning. Red now
  means the key is to one of your own accounts here. (As in Sidecar.)
- **A wallet connection is no longer called a private key.** Some apps write the connection’s own key as an
  nsec, and the card took it for yours.
- **Approval cards take less room.** A red warning has a line at the side instead of a box. A message that
  holds a secret shows an icon for what it is, and who it is with. (As in Sidecar.)
- **The card after an update stays on one line.** Its link is now “What’s new”, and the text beside it is
  shorter in the languages that wrapped. (As in Sidecar.)

## [1.2.1] - 2026-12-29

- **Send and Receive stay in reach.** Scroll down the Wallet tab, and the small balance at the top has
  them beside it, with the button that hides amounts.
- **The wallet row is there from the start.** It used to appear a moment after the accounts and push them
  down. A soft bar holds the place of a balance still on its way. (As in Sidecar.)
- **A long balance stays on one line,** shortened if it has to be.
- **Pasting text that isn’t an amount no longer fills in a number.** A line with a 3 in it was read as 3
  sats. (As in Sidecar.)
- **Send says when an invoice expires,** in a box with its amount and description. (As in Sidecar.)
- **A smaller download, with a limit.** Coaster will always be small enough to fit on a floppy disk.

## [1.2.0] - 2026-12-27

- **A shorter card after an update.** The link to what’s new sits beside the version you came from. (As in
  Sidecar.)
- **Withdraw links.** Receive has a Withdraw tab: paste an LNURL-withdraw link or an LNURLcash note, see
  who pays and how much, and take it into your wallet. One pasted into Send opens there too. (As in Sidecar.)
- **QR codes have a brightness slider, and a button that enlarges them.** They stay white in Blackout unless
  you dim them, and are the same size as Sidecar’s.
- **Fewer check marks.** The active account’s outline and a backed-up wallet’s words say enough. (As in Sidecar.)
- **Settings ends with the logos,** Coaster by Sidecar.
- **Removing the active account moves you to the first one in your list,** in the order you dragged them
  into. (As in Sidecar.)

## [1.1.0] - 2026-12-26

- **A new look for the tabs.** Accounts, Activity, Sites and Wallet now sit on cards that float over the
  background. The active account has an outline, with its wallet on the same card.
- **Your Lightning address is on the Wallet tab.** Press it to copy it, or show its QR code. It appears
  when your wallet connection includes one. (As in Sidecar.)
- **The Wallet tab reads more like Sidecar’s:** the balance in the center, arrows on Send and Receive,
  and received amounts in green. Manage wallet is below the transactions, and says in orange when the
  wallet isn’t backed up.
- **The small balance that stays as you scroll the Wallet tab** is a floating card too. Press it to go
  back to the top. (As in Sidecar.)
- **A backup sheet for your key.** One page to print or keep, with the key as text and as a QR code. Choose
  the plain key, or one encrypted with a password. (As in Sidecar.)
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
- **Sites can name Coaster at sign-in** even when another wallet is installed beside it.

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
