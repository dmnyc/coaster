# Approval flows in Sidecar and Coaster

When a site has to ask, when it does not, and what each answer covers. **This file is the same in both
repositories.** It describes what the apps do today. Someone who uses one should already know the other.

`test/approval-flows.test.js`, also the same in both, runs each app's own rules against the tables here.

## Principles

1. Users' trust comes first. When safety and fewer prompts conflict, safety wins.
2. Every card should earn its place. People stop reading prompts that never matter, so a needless one
   is a safety problem too.
3. An answer covers what the card said, and nothing wider.
4. Permission belongs to one account on one site. It never carries over to another account.
5. Behavior and wording match in both apps unless [Differences](#differences) says why not.

## What a site can be set to

| Level | What it means |
|---|---|
| Ask every time | The default. |
| Trusted | Signs, encrypts and reads messages without a card, except what [always asks](#always-asks). Payments are separate. |
| Read only | Shares the public key and relays. Everything else asks. |
| Blocked | Refuses everything, payments included. |

## Order of the checks

1. Blocked: refuse.
2. The site names an account the app does not hold: refuse. Never use another account in its place.
3. Something that [always asks](#always-asks): show a card.
4. Two or more accounts are signed in on the site, and it did not say which one: show a card, even if
   the site is trusted. See [More than one account](#more-than-one-account).
5. Trusted, or covered by an earlier answer: sign without a card.
6. Otherwise: show a card.

If the app is locked, the PIN is needed whatever the answer above.

## Always asks

No level, window or earlier answer skips these.

- A post with a script in it, or a wallet connection, recovery phrase or private key in something
  signed or sent.
- Reading a secret: a private key, a signer link, a recovery phrase or a wallet connection. Asked once
  per secret, per site and account, on a calm card that says what it is: apps open your messages when
  you sign in, and secrets turn up in them. The warning is red only for the key to one of the accounts
  saved here. For your own wallet connections, one Allow covers them all on that site; for your own
  recovery phrases, only the one. A connection can be cut off after a leak. A phrase cannot.
- A new profile, follow list, mute list or trust provider list that loses much of what the last one
  had, or a follow list that suddenly grows by hundreds.
- A request to vanish.
- On a trusted site, deletions past the hourly limit.

## What earlier answers cover

| Answer | Covers | Until |
|---|---|---|
| Allow once, for the public key | The same question again from that site | 20 seconds |
| Allow once, for reading a message | More messages from other people, from that site. Never notes to yourself. | 60 seconds |
| Sign, for app data (30078) | More app data from that site | 60 seconds |
| Sign for 30 min | Everything but the [high-risk kinds](#high-risk-kinds) | 30 minutes, ended early, or you switch account |
| Always sign | One kind, or one record of it. Never the high-risk kinds. | Removed on the site's page |
| Trust this site | See the levels above | Changed on the site's page |
| A payment budget | Payments under the large-payment amount | Spent, then refills daily |

Locking the app ends the first four. Two more things go without a card on a site the account has signed in to: a normal relay login (22242),
and app data on a site with two or more accounts, unless it looks like wallet data.

### Numbers

| Name | Value |
|---|---|
| Signatures of one kind before Always sign is offered | 3 |
| Window after allowing the public key | 20 seconds |
| Window after allowing a read | 60 seconds |
| Window after signing app data | 60 seconds |
| Longest timed signing | 30 minutes |
| Deletions a trusted site may sign in an hour | 10 |

## High-risk kinds

Never covered by the 30 minutes or by Always sign, and never answered in a group. **A trusted site does
sign them without a card**, unless something under [Always asks](#always-asks) applies.

| Kinds | What |
|---|---|
| 0, 3, 10000-19999 | Profile, follows, and every list that replaces the last one |
| 5, 62 | Deletion, request to vanish |
| 9734 | Zap request |
| 22242 | Relay login |
| 23194, 23195, 24133 | Wallet and remote signer messages |

## Offers on a sign card

A first sign card has **Sign** and **Reject**, and nothing about stopping the questions.

- From the second signature of a kind, a quiet line offers 30 minutes.
- After the third, the next card offers **Always sign** or **Not now**. Not now starts the count over.
- With two or more accounts signed in on the site, it offers 30 minutes and never Always sign.
- **Trust this site** is on sign-in, read and encrypt cards, not on sign cards, and never beside a warning.

## More than one account

- A site stays with the account that signed in to it. Switching account in the app does not move it.
- If two or more have signed in, the card asks who is posting each time, unless the site says who.
  Trust does not skip this. The 30 minutes does, for that account.
- Choosing another account on a sign card counts for that one signature.
- Choosing an account that is not signed in there cancels the request, and says to sign in again.

## The card

- It names the site, the account and the action. A warning has to be read before the main button works.
- Buttons ignore presses for a moment after a card appears.
- Requests of the same kind, from one site and account, can be answered together. The card lists each.
  Logins to a website (27235, 24242), deletions and anything with a warning get a card each.
- The panel and the pop-up window offer the same choices.

## Payments

- Every payment asks unless the site has a budget that covers it. Trust does not cover payments.
- A payment at or over the large-payment amount asks whatever the budget, and takes a second press.
- An invoice with no amount is refused.

## Known gaps

Accepted for now. Written down so nobody finds them twice.

- A trusted site can replace a profile, lightning address included, or a relay list without a card. The
  loss check does not notice a changed value.
- A trusted site can sign in to another website as you (27235). Apps use the same thing for uploads.
- If a site shows one account but only another signed in through the app, a site that does not say who
  is posting gets the one that signed in.

## Differences

| | Sidecar | Coaster | Why |
|---|---|---|---|
| Auto Zaps | Yes, with limits | No | Coaster is the lite edition |
| Don’t ask which account, per site | On the site's page. Uses the active account, if it has signed in there. | No switch for it | Not decided, only missing |
| Read only level | Can be chosen | Kept if a vault brings it, not offered | Fewer choices |
| Settings for app data, and for 30 minutes on several accounts at once | In Settings | Obeyed if a vault brings them, not shown | Fewer choices |

## Tried and dropped

- **Offer Trust after three signatures of any kind** (2026-12). It meant fewer cards, but Trust also
  reads messages and signs high-risk kinds, so small approvals led to a wide one.
- **Make Trust ask about profile and relay changes** (2026-12). Set aside so that Trust means what it
  did before, until approval flows are reviewed as a whole.
- **Once, 30 min and Always in a row on every card** (Sidecar 1.17). Replaced in 1.18 by one question
  first, and offers later.

## Changing this

1. Change this file first, in the same pull request as the code.
2. Say what a hostile site could do after the change that it could not do before.
3. Make the same change in the other app, or add a row to Differences with the reason.
4. Copy this file and its test across unchanged. Coaster's `node scripts/core.mjs compare` shows any
   difference.
