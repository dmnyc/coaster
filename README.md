# Coaster

A simple multi-account Nostr signer with a Lightning wallet for each account, in your
browser sidebar. By Sidecar; its home will be sidecar.top/coaster.

In development, for private testing. To try it: `chrome://extensions`, turn on Developer mode,
Load unpacked, and choose this folder. There is no build step.

- `npm test` runs the tests, including the check that no shared module was edited here. The
  `*.browser.test.js` files run the real extension in Chrome for Testing and skip without it.
- `npm run package` writes `dist/coaster-<version>.zip` and fails if it is over 1.5 MB.
- `npm run compare-core -- ../sidecar origin/main` lists shared modules that differ from
  Sidecar's.

`core-sources.json` lists every file shared with Sidecar and the commit it came from.
Sidecar is the source of truth: change a shared file there, then copy it here with
`node scripts/core.mjs update ../sidecar origin/main`.

| Where | What |
| --- | --- |
| `background.js` | The worker. Its first lines list the files it loads and what each does |
| `sidepanel.js`, `panel-*.js` | The panel and its tabs |
| `approval-card.js` | The one approval card, used by the panel and by the popup (`prompt.js`) |
| `ui.js`, `style.css` | What every page shares |
| `brand/README.md` | Name, mark, color, type and voice |
