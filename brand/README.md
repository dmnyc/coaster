# Coaster brand guidelines

## Name

**Coaster**, written as a normal word in text. All capitals only in the logo. Never "Coastr".

Store name: **Coaster | A Simple Nostr Signer**. "Coaster" is not translated; the rest is,
plainly.

**Coaster by Sidecar.** It is part of Sidecar, not a separate brand: say "by Sidecar" once on
every page, listing and screen that introduces it. Where there
is room it is "by" and Sidecar's logo, on one baseline: the coupe in its own four tones,
the lettering in the color of the text, cream in Dimmed and gray in Blackout. In Blackout the coupe's
tones are grays too. It sits at the foot of the page, apart from Coaster's logo, and is made from the
official one by `scripts/sidecar-logo.mjs`.
It has no domain of its own. Its home is **sidecar.top/coaster**.

## Mark

A drink stain: the ring a glass leaves, with the liquid pooled at the lower right.

| File | Use |
| --- | --- |
| `../icons/icon.svg` | The mark, 24px and up |
| `../icons/icon-small.svg` | The mark with a heavier ring, below 24px |
| `icon-filled.svg`, `icon-filled-small.svg` | The browser's icons (`../icons/icon*.png`), and anywhere the background is not ours |
| `logo-horizontal.svg`, `logo-horizontal-on-dark.svg` | Headers, website, documents |
| `logo-stacked.svg`, `logo-stacked-on-dark.svg` | About screen, store art, square spaces |
| `readme-banner.webp` | The top of the repository’s README |

The mark is drawn from four circle radii (240, 220, 80 and 125) that meet at exact tangents,
and the logo's spacing comes from the mark. The numbers are in `scripts/icon.mjs` and
`scripts/logo.mjs`. Change them there and run the scripts; do not edit the SVGs by hand.

**Filled:** the ring's inside is Ink (`#18181B`). A toolbar can be any color,
and a hollow ring lets it through. On Coaster's own surfaces the ring stays hollow.

**Default picture:** an account without one wears the mark in Eggshell (`#F0EAD6`) on Ink, in both modes
(`../icons/person.svg`). Orange is for Coaster itself, so a person is never mistaken for the logo.

**Clear space:** a quarter of the mark's width on every side.
**Smallest size:** mark 16px, horizontal logo 100px wide, stacked logo 64px wide.

## Color

| Name | Hex | Use |
| --- | --- | --- |
| Orange | `#EA772F` | The mark. In the interface, buttons and accents |
| Ink | `#18181B` | The name and text on light; the dark background |
| White | `#FFFFFF` | The name and text on dark; the light background |

Orange on white is 2.9:1, too faint for text. Set text on an orange button in Ink (6.1:1),
and never use orange for small text on white.

The interface is always dark, in two modes:

- **Dimmed**, the default: a penny-tiled bar by candlelight. The candle is out of view at the lower
  right, where the pool in the mark is. Cream text (`#F8EBDA`), warm browns, orange buttons.
- **Blackout:** the candle is out. Black, a trace of the tile, and one gray (`#7B7B7B`), as dark as WCAG AA allows.
  That is for the interface: account names are `#E0E0E0` and profile pictures keep their color. The one color left in the interface is a muted
  red (`#BB6158`) on the
  warnings that hold an approval. This is the only place the mark turns gray. Whatever color says in Dimmed must also be said by an icon, a border or words.

## Type

- **Logo:** Outfit Medium capitals, already converted to outlines. Do not retype it.
- **Interface:** Manrope, on Ink. The logos for light backgrounds are for websites and print.

## Do not

- Turn, flip or recolor the mark (Blackout aside), or fill the ring with anything but Ink.
- Put the hollow mark on a photo, a gradient, or a color.
- Stretch it, outline it, or add a shadow.
- Combine it with Sidecar's glass.

The tile is `textures/penny-tile.svg`, drawn by `scripts/tile.mjs`: exact geometry, never a
picture or a generated texture. The light is in `style.css`.
Text must pass WCAG AA beside the flame too; the tests measure the brightest spot.

## Layout

- Words have room: at least 8px between text and a control, and no paragraph that ends on a word
  or two alone. `test/spacing.browser.test.js` measures it on every screen.
- An arrow in a dropdown never touches its edge: it has the same 12px the text has on the other
  side. Use `UI.dropdown`, not a bare `select`.

## Voice

Plain and brief. Say what happened and what to do next, in one sentence if possible.
Sidecar may be charming; Coaster is quiet.
