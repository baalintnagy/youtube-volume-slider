# Custom Volume Slider for YouTube

A Chrome extension (Manifest V3) that replaces YouTube's volume slider with a customizable one, in videos, Shorts and embedded players.

![Settings page](store/screenshot-1-log-curve.png)

## Features

**Volume curves.** YouTube's slider is linear, but hearing is logarithmic, so most of the useful range sits in the bottom quarter of the slider. You can pick:

| Curve                            | What it does                                                                                                                                                                                                               |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Logarithmic (dB)** _(default)_ | Each step is the same number of decibels. You set the dynamic range (10–90 dB, default 40). The curve is still exactly 0 at the bottom and 100% at the top.                                                                |
| **Power**                        | output = positionⁿ, with n adjustable (0.2–8).                                                                                                                                                                             |
| **Linear**                       | Same as YouTube's slider.                                                                                                                                                                                                  |
| **Bézier**                       | A CSS‑style `cubic-bezier()`. Drag the two handles on the graph.                                                                                                                                                           |
| **Custom points**                | Click the graph to add points, drag them, and double‑click to remove. The points are joined with monotone cubic interpolation, so the curve never overshoots them. Editing in the dB view gives fine control near silence. |

You can also set a **maximum output** cap, and turn any curve into editable custom points with one click.

**Appearance.** You can change the width (30–400 px), track height, handle size (or hide the handle), corner radius, and the fill, handle, track and label colors, plus track opacity. There are also:

- an optional label next to the slider showing position %, actual output % or dB
- a hover tooltip
- a "collapse until hovered" mode that works like YouTube's slider
- five presets

**Smooth audio**

- The volume is applied with full floating‑point precision, not YouTube's 1% integer steps. This matters at the quiet end of a logarithmic curve.
- Changes ramp over a short, configurable time (default 60 ms), so dragging never clicks or crackles.
- YouTube's loudness normalization still works.
- New `<video>` elements are patched synchronously, from a MutationObserver microtask, before they can make a sound. Ads and video changes don't cause volume jumps.

**Controls.** You can drag or click the slider, use the mouse wheel over it (with smooth trackpad support), and use the arrow keys, Home and End when it has focus. ↑/↓ in the player move _this_ slider and show an on‑screen volume readout. The mute button and the M key keep working, and moving the slider unmutes. While casting, the slider shows and sets the TV's own volume, without your curve; your position on the computer is kept for when you stop. The TV gets the new volume when you stop moving the slider, at most every 4.5 seconds, because some TVs end up at the wrong volume otherwise. In Shorts, ↑/↓ keep moving between videos.

**YouTube player (experimental).** Optional extras for YouTube's own player, all off by default. They rely on YouTube's player markup, so a YouTube update can break them:

- recolor the time slider, the autoplay switch and the loading spinner (this also keeps Chrome's Auto Dark Mode from darkening them)
- add a repeat switch next to autoplay, with its own on, knob and icon colors. It turns the video's loop on and off, and it stays in step with the "Loop" item in YouTube's right-click menu. While casting, it also repeats the video on the TV: YouTube can't loop there, so the extension jumps back to the start a few seconds before the end: 5 at first, then 1.5 to 7 depending on how fast the TV responds, and less in very short videos. Keep the YouTube tab open for this.

**Other.** It works on youtube.com and in embedded players (youtube.com/embed, youtube‑nocookie.com). Settings sync across your Chrome profile and apply live to open tabs. You can export and import settings as JSON.

## How it works

```
 bridge.js (isolated world)            main.js (page world)
 ───────────────────────────           ───────────────────────────────────────
 chrome.storage.sync  (settings) ──►  CustomEvent 'yvs:state' ──► curve + UI
 chrome.storage.local (position) ◄──  CustomEvent 'yvs:save-position'
```

YouTube keeps its own 0–100 volume and writes `video.volume = volume/100 × normalization`. The extension does three things:

1. It pins YouTube's own volume at **100**, through the player API (`setVolume`).
2. It overrides the `volume` property on each `<video>` **instance**. When YouTube writes a value, the extension remembers it and plays `value × curve(position)`. When YouTube reads the value back, it gets exactly what it wrote. Because YouTube always sees its own value, it never "corrects" the volume, and there's no feedback loop or jitter.
3. It hides `.ytp-volume-panel` and puts the custom slider in its place in `.ytp-volume-area`.

The DOM is built without `innerHTML`, because YouTube enforces Trusted Types. Turning the extension off removes the override and gives YouTube its slider back at the same loudness.

## Project layout

```
manifest.json
src/shared/     curves.js (math) · settings.js (schema/defaults) · format.js (display text)
                slider.js + slider.css (widget)
src/content/    bridge.js (isolated world) · gain.js (per-video gain) · player-theme.js
                (seek bar / autoplay / spinner restyling) · repeat-switch.js (repeat
                switch) · cast-repeat.js (repeat while casting)
                · cast-volume.js (volume while casting) + main.js (page world)
src/options/    full settings page with the interactive curve editor
src/popup/      quick toggle / curve / width
icons/          extension icons (generated by scripts/make-icons.py)
store/          Chrome Web Store promo tiles and screenshots
site/           GitHub Pages site (landing page + privacy policy)
test/           unit tests (node:test) and end-to-end tests (real Chrome)
scripts/        build (zip), site build, screenshots, icons
```

## Development

Requirements: Node 18+ and Google Chrome.

```bash
npm install          # dev tools: Prettier, ESLint, playwright-core (e2e)
npm run check        # lint + format check + unit tests
npm run format       # apply Prettier formatting
npm test             # unit tests: curve math and settings validation
npm run test:e2e     # real Chrome: a mock YouTube player plus the unpacked extension
npm run build        # -> dist/youtube-volume-slider-<version>.zip
```

Source style follows the PermaFormula web conventions: four-space indentation, a
100-column target (two spaces for YAML), single quotes and trailing commas, applied
by Prettier (`.prettierrc.json`). ESLint (`eslint.config.mjs`) enforces braces on
every conditional and loop body, `===`, `const`/`let`, template literals instead of
string concatenation, and explicit (non-implicit) type coercion. Unused catch
bindings are omitted (`catch {`). Preferring collection operations over loops
without extra mutable state remains a review requirement. CI runs lint and the
format check.

If Chrome isn't found automatically, set `CHROME_PATH`. On Windows, for example: `set CHROME_PATH=C:\Program Files\Google\Chrome\Application\chrome.exe`.

**Load it unpacked:** open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select this folder. After you edit the code, click the extension's reload button and refresh the YouTube tab.

## Publishing to the Chrome Web Store

The first release is manual, because the Web Store API can only update an
existing item.

1. Bump `version` in **both** `manifest.json` and `package.json`. The build fails if they differ.
2. Run `npm run check && npm run test:e2e && npm run build`.
3. Go to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole). There's a one‑time US$5 registration fee. Click **New item** and upload `dist/youtube-volume-slider-<version>.zip`.
4. Fill in the listing from [`STORE_LISTING.md`](STORE_LISTING.md). It has ready‑to‑paste text, the single‑purpose statement, permission justifications and data‑use answers. Upload the images from `store/`.
5. Paste the privacy policy URL from the project site:
   `https://baalintnagy.github.io/youtube-volume-slider/privacy.html`
   (see [Project site](#project-site-github-pages)).
6. Submit for review.

### Automated releases (GitHub Actions)

`.github/workflows/ci.yml` runs lint, the format check, unit tests and the e2e tests
(in Playwright's Chromium) and builds the zip on every push and pull request. When
you push a `v*` tag, a second job checks that the tag matches `manifest.json`,
uploads the zip to the Chrome Web Store, submits it for review and creates a GitHub
release with the zip attached.

One-time setup:

1. In [Google Cloud Console](https://console.cloud.google.com/), enable the
   **Chrome Web Store API** and create an OAuth client (type **Desktop app**).
2. Get a refresh token for the scope `https://www.googleapis.com/auth/chromewebstore`,
   signed in with the account that owns the item (for example with the
   [OAuth Playground](https://developers.google.com/oauthplayground/) using your own
   client ID and secret).
3. In the GitHub repository, create an environment named `chrome-web-store`
   (optionally with required reviewers, so each release waits for your approval)
   and add:
    - secrets `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`;
    - variables `CWS_PUBLISHER_ID` (Developer Dashboard > Publisher > Settings) and
      `CWS_EXTENSION_ID` (the item's 32-character ID).

To release:

```bash
# bump "version" in manifest.json and package.json, commit, then:
git tag v1.0.1
git push origin main v1.0.1
```

Publishing goes through Web Store review as usual. To upload without submitting,
run `node scripts/publish-cws.mjs dist/<zip> --upload-only` with the same
variables set.

## Project site (GitHub Pages)

`site/` holds the landing page and the privacy page. `npm run build:site` renders
them into `dist/site`. The privacy page's body comes from [`PRIVACY.md`](PRIVACY.md),
so the policy has one source. The screenshots and icon are copied from `store/`
and `icons/`.

`.github/workflows/pages.yml` deploys the site on every push to `main` that touches
the site, the policy, the manifest or the images. You can also run it by hand from
the Actions tab.

One-time setup: in the repository, go to **Settings → Pages** and set **Source** to
**GitHub Actions**. The site is then served at
`https://baalintnagy.github.io/youtube-volume-slider/`.

The **Install** buttons link to the Chrome Web Store listing. The item ID defaults to
`ppcbpogpoimbggkgilmoggobihmbcfbo`; to point them elsewhere, set a **repository**
variable `CWS_EXTENSION_ID` (Settings → Secrets and variables → Actions → Variables)
and rerun the Pages workflow. A variable that only exists in the `chrome-web-store`
environment isn't visible to the Pages job.

To preview locally:

```bash
npm run build:site
```

```bash
python -m http.server 8765 --directory dist/site
```

## License

MIT. This project is not affiliated with YouTube or Google.

Use manual CI dispatch to upload a built package; disable `publish` to skip
submission for review. Validate credentials without changing the store item with
`node scripts/publish-cws.mjs --status-only` and the same CWS environment settings.
