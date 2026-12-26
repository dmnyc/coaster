# Coaster

![Coaster. What you love about Sidecar, only less of it.](brand/readme-banner.webp)

A simple multi-account Nostr signer with a Lightning wallet for each account, in your browser
sidebar. By [Sidecar](https://sidecar.top).

- **Several accounts.** Each site stays with the account it signed in with.
- **You see it first.** What will be signed or paid, and by whom, before it happens.
- **A wallet for each account**, over Nostr Wallet Connect. Coaster never holds your money.
- **Small.** Under 1 MB, no build step, no analytics, 21 languages.

Website: [sidecar.top/coaster](https://sidecar.top/coaster) ·
[Privacy](PRIVACY.md) · [Changes](CHANGELOG.md) ·
[Feedback](https://sidecar.top/coaster/feedback)

## Try it from source

Chrome 116 or later: `chrome://extensions`, turn on Developer mode, Load unpacked, choose this
folder. Firefox 128 or later: `about:debugging#/runtime/this-firefox`, Load Temporary Add-on,
choose `manifest.json`. To have About show the commit, run `node scripts/stamp-version.mjs` first.

## Working on it

- `npm test` runs the tests, including the check that no shared module was edited here. The
  `*.browser.test.js` files run the real extension in Chrome for Testing and skip without it.
- `npm run package` writes the packages for both stores to `dist/`, and fails over 1.5 MB. Only a
  clean checkout of the version’s tag gives packages for upload; see [REVIEWERS.md](REVIEWERS.md).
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
