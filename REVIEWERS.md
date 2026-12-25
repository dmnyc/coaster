# For reviewers

Coaster is plain JavaScript with no build step, minification or remote code. What ships is what is
in the repository, apart from `manifest.json`: the repository keeps both browsers’ keys so the
folder loads unpacked in either, and each package keeps its own browser’s.

## Reproduce the packages

With `git`, `node` 18 or later and `zip`, on a clean checkout:

```sh
git checkout v1.0.0
npm run package
```

This writes `dist/coaster-1.0.0-chrome.zip`, `-firefox.zip` and `-source.zip` and prints their
SHA-256. Files carry the commit’s date and are added in sorted order, so the same tag gives the
same bytes. Compression can differ between versions of `zip`; the files inside do not. There are no
dependencies to install.

For the Firefox package the script removes `side_panel`, `minimum_chrome_version`,
`background.service_worker` and the `sidePanel` permission. Both packages gain `version.js`, one line
with the commit they were built from, which About shows. Nothing else is changed.

## Code we did not write

| File | Origin | Changed? |
| --- | --- | --- |
| `nostr-tools.js` | `nostr-tools@2.23.11`, `lib/nostr.bundle.js` from npm | No |
| `qrcode-generator.js` | `qrcode-generator@2.0.4`, `dist/qrcode.js` from npm | No |
| `nip49.js` | `export * from "nostr-tools/nip49"`, bundled from the same package with `esbuild@0.28.1 --bundle --format=iife --global-name=SidecarNip49` | Generated, readable |

Their SHA-256 are in `core-sources.json`. The parent project’s
[VENDOR.md](https://github.com/dmnyc/sidecar/blob/main/VENDOR.md) has the script that rebuilds them.

Long lines in `ui.js` are SVG paths for icons. `qrcode-generator.js` and `nostr-tools.js` are
readable bundler output.

## Permissions

`https://*/*` and the content scripts: any site can be a Nostr app, and it finds the signer as
`window.nostr`. `pay-card.js` looks for a Lightning invoice in an open payment window and offers to
pay it, only on sites the user signed in to with Coaster. `scripting` puts the bundled `content.js` and
`pay-card.js` back into tabs that were open during an
update (`background.js`, `reconnectOpenTabs`). `alarms` and `idle` lock the keys after a time away.

## Try it

1. Open Coaster and choose a PIN of 8 characters.
2. Accounts → Create a new account.
3. Open any Nostr web app, for example https://jumble.social, and sign in with a browser extension.
   Coaster shows what the site asks for.

The wallet needs a Nostr Wallet Connect address from a Lightning wallet. Nothing else depends on it.
