# Airbnb's landing page, taken apart

Analysed 19 October 2026 against `https://www.airbnb.co.za/`.
Technique and structure only — no markup, CSS or assets were copied.

## The headline

Airbnb's home page downloads **601 KB of HTML** and, until its JavaScript has
run, shows **562 characters of text**. Three of those lines read:

> Homes on Airbnb — **0 of 0 items showing**

Not one price, not one listing name, not one destination, not one photograph.
There is a `<noscript>` apologising for it.

## The measurements

| | Airbnb |
|---|---|
| HTML | 601 KB |
| …of which inline `<script>` | **389 KB** across 57 blocks |
| …of which inline `<style>` | 81 KB |
| …actual markup | 131 KB |
| `<img>` tags in the HTML | **1** |
| Visible text without JS | 562 characters |
| Internal links a crawler can follow | 5 |
| `rel=preload` hints | 42, all to `a0.muscache.com` |

Their image CDN serves a fixed width ladder — `im_w=` of 120, 240, 480, 720,
960, 1200 — and the font is a variable face, `Airbnb Cereal VF`, with nine
`@font-face` rules and, oddly, no font preload.

## What they get right, and we now copy

1. **Critical CSS inline.** 81 KB of it, so the first paint needs no second
   round trip for styles.
2. **Aggressive preloading** of the images that matter.
3. **A fixed image width ladder** rather than arbitrary sizes.

## What they get wrong, and we now beat

Their page is a JavaScript shell. Everything a guest came for — prices,
photographs, place names — arrives only after 389 KB of script has been
parsed and executed, and then after further network round trips. On a good
laptop on fibre that is invisible. On a phone on a bad line in South Africa
it is the whole experience.

**We had a smaller version of the same disease**, and this analysis is what
caught it:

| | Ours, before | Ours, now |
|---|---|---|
| Visible text without JS | 2 739 chars | **5 778 chars** |
| A listing name in the HTML | no | **yes** |
| A price in the HTML | no | **yes** |
| An evidence score in the HTML | no | **yes** |
| Listing cards in the HTML | 0 | **8** |
| Images with a real `src` | 0 | **13** |
| Links a crawler can follow | 36 | **44** |
| Bytes before the first listing appears | 116 KB over **4 sequential round trips** | **87 KB over 2** |

The hero photograph was the worst of it. Its `src` was empty in the HTML and
filled in by the script, so the largest image on the page could not even
begin downloading until `app.js` had parsed. It now ships in the markup with
`fetchpriority="high"` and a `rel=preload`.

## How it was done

`tools/prerender.mjs`. It loads `assets/app.js` under a stub DOM and calls
the **real `cardFor()`** to generate the cards, then writes them into
`index.html`.

That detail matters: there is exactly one card implementation. A second one
written in Python for the build would drift from the browser's within a
month, and the two would quietly disagree. Run it after any change to
`app.js` or `data.json`:

    node tools/prerender.mjs

`app.js` then checks whether the grid already holds cards and skips its first
render if so, keeping the paint the visitor already has. Every filter, sort,
search and category press after that renders exactly as before. Saved hearts
are marked from `localStorage` once the script runs, since a baked-in card
cannot know what this browser has saved.

## Verified after the change

- 5 cards on load, correct order, no duplication
- Backup-power filter: 5 → 3 → 5
- Category "Proven backup": 3 of 5, verified only
- Hero loads from the markup
- Saved hearts survive the prerender
- No console errors
- Link audit clean: 173 links across six pages

## Worth doing next

- **Prerender the journal too.** `blog.html` still builds its cards from
  `blog.json` in the browser, so it has the problem `index.html` just lost.
- **An image width ladder.** Ours are single fixed-width JPEGs. A `srcset` at
  480/900/1200 would stop a phone downloading a 900px photo for a 320px slot.
- **Inline the critical CSS.** `app.css` is 52 KB and blocks the first paint.
  The part needed above the fold is a fraction of that.
