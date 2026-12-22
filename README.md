# Coaster

A simple multi-account Nostr signer with a Lightning wallet for each account, in your
browser sidebar. From the makers of Sidecar.

In development. There is nothing to install yet.

- `npm test` runs the tests, including the check that no shared module was edited here.
- `npm run compare-core -- ../sidecar origin/main` lists shared modules that differ from
  Sidecar's.

`core-sources.json` lists every file shared with Sidecar and the commit it came from.
Sidecar is the source of truth: change a shared file there, then copy it here with
`node scripts/core.mjs update ../sidecar origin/main`.
