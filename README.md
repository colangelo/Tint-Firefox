<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/icon-dark.png">
    <img src="assets/icon-light.png" alt="Tint icon: five window cards, one per colour" width="128">
  </picture>
  <br>
  Tint
</h1>

<p align="center">
  <a href="https://addons.mozilla.org/firefox/addon/colorful-windows-enhanced/"><img src="https://img.shields.io/amo/v/colorful-windows-enhanced?label=Firefox%20Add-ons" alt="Firefox Add-ons version"></a>
  <a href="https://addons.mozilla.org/firefox/addon/colorful-windows-enhanced/"><img src="https://img.shields.io/amo/rating/colorful-windows-enhanced" alt="Rating"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green.svg" alt="MIT licence"></a>
</p>

A Firefox extension that gives every browser window its own colour, so you can tell your windows apart at a glance.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/popup-dark.png">
    <img src="assets/popup-light.png" alt="Tint's popup: Quick Pick colours, a preview of the current and the selected colour, and the preset, harmony, palette and custom sections" width="360">
  </picture>
</p>

## What it does

- **New windows get a colour by themselves.** Tint picks the least-used of 32 curated themes, so the colours stay
  varied, and frees a colour when its window closes.
- **Pick your own colour** from the toolbar button: 12 Quick Pick colours, 60 presets sorted by hue, any hex value, and
  a preview of the current colour next to the one you selected.
- **Colour tools:** complementary, triadic, analogous and monochromatic harmonies, and 16-colour palettes from any base
  colour.
- **Readable text:** the tab and toolbar text colour follows WCAG contrast rules for the colour you chose.
- **Colours survive a restart,** and they come back when another extension resets the browser theme (Dark Reader's
  "Change browser theme", for example).
- **Light and dark:** the popup follows your system setting. It also opens as a full tab, with every section expanded.

Tint stores your colours in your Firefox profile only. It collects nothing and sends nothing.

## Install

From Firefox Add-ons: **[Tint on addons.mozilla.org](https://addons.mozilla.org/firefox/addon/colorful-windows-enhanced/)**.
It needs Firefox 142 or later, on the desktop. Chrome is not supported: Tint uses Firefox's per-window `theme` API.

To try the source instead:

1. Download or clone this repository.
2. In Firefox, open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on** and pick `manifest.json`.

Firefox removes a temporary add-on when it restarts.

## Build and test

There is nothing to compile: Firefox runs the files as they are. With [just](https://github.com/casey/just),
[Node.js](https://nodejs.org) (for `web-ext`) and [uv](https://docs.astral.sh/uv/) (for the test):

```bash
just lint      # web-ext lint, the same check the release workflow runs
just test      # readable text on every colour; colours survive another extension's theme change (headless Firefox)
just package   # build the .xpi and the source archive
```

Without just: `npx web-ext lint --source-dir .` and `npx web-ext build --source-dir .`.

## How it works

Tint uses Firefox's `theme.update(windowId, …)` to colour each window's frame, tabs and toolbar. When a window opens,
the background script gives it the least-used theme; a colour you pick yourself is kept per window and restored after a
restart. When another extension changes the global theme, Firefox drops every per-window theme, so Tint paints its
windows again straight after.

## Credits

Tint began as a fork of [Colorful Windows](https://github.com/DaveDuck321/Colorful-window-theme) by DaveDuck321
(MIT, © 2021-2022 Thomas Grant). It kept the idea of a colour per window and the MIT licence, and added the colour
picker, the presets, the harmony and palette tools, the popup and tab views, dark mode, and colours that survive a
restart.

Version history: [CHANGELOG.md](CHANGELOG.md). Licence: [MIT](LICENSE).
