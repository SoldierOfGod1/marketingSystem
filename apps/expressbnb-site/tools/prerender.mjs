/**
 * Bake the listing cards into index.html.
 *
 * Why: Airbnb's landing page ships 601 KB and renders 562 characters of text
 * until its JavaScript has run — "0 of 0 items showing" is literally what a
 * crawler, or a phone on a bad line, receives. Ours was doing a smaller
 * version of the same thing: four sequential round trips, 116 KB, before one
 * listing appeared.
 *
 * This runs the REAL cardFor() out of assets/app.js, so there is exactly one
 * card implementation and this build can never drift from what the browser
 * renders. Run it after changing app.js or data.json:
 *
 *     node tools/prerender.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const data = JSON.parse(read('assets/data.json'));
const src = read('assets/app.js');

/* Enough of a DOM for the module to evaluate. Nothing here is rendered into;
   we only want the pure functions out the other side. */
const stub = {
  document: {
    getElementById: () => null, querySelector: () => null,
    querySelectorAll: () => [], addEventListener() {}, title: '',
  },
  localStorage: { getItem: () => null, setItem() {} },
  location: { search: '' },
  fetch: () => Promise.reject(new Error('prerender does not fetch')),
  URLSearchParams,
  console: { ...console, error: () => {} },
};

const api = new Function(
  ...Object.keys(stub),
  `${src}\n;return { cardFor, scoreFor, buildResilience, SORTS };`,
)(...Object.values(stub));

const now = new Date();
const F = data.freshnessDays;

/* The default view: every listing, ordered the way the page orders it on
   load — most proven first — and with no dates, so no stay totals. */
const all = data.listings
  .map((l) => ({ ...l, _score: api.scoreFor(l, F, now) }))
  .sort(api.SORTS.proven);

const grid = all.map((l) => api.cardFor(l, F, now, null)).join('\n');

/* The rail shows only places with approved evidence, same rule as renderRail. */
const proven = data.listings.filter((l) =>
  Object.values(api.buildResilience(l, F, now)).some((c) => c.state === 'verified'));
const rail = proven.map((l) => api.cardFor(l, F, now, null)).join('\n');

const count = `${all.length} of ${data.listings.length} places`;

/* ---- write it in ---- */

let html = read('index.html');

/* Replace only what lies between the markers.
 *
 * The first version of this matched from the opening <div> to the first
 * </div> it found — which is inside the first card, not at the end of the
 * grid. So a second run nested its own output inside its own output, the
 * file doubled every time, and the markup went unbalanced in a way browsers
 * silently corrected. Markers cannot do that, and this is now safe to run
 * as many times as you like. */
const slot = (id, contents) => {
  const re = new RegExp(`(<!-- ${id}:start -->)[\\s\\S]*?(<!-- ${id}:end -->)`);
  if (!re.test(html)) throw new Error(`no ${id}:start / ${id}:end markers in index.html`);
  html = html.replace(re, `$1\n${contents}\n    $2`);
};

slot('grid', grid);
slot('rail', rail);
html = html.replace(/(<span class="label" id="count">)[\s\S]*?(<\/span>)/,
  `$1${count}$2`);

/* The hero is the largest paint on the page. Leaving its src empty for the
   script to fill meant it could not even begin downloading until app.js had
   parsed. */
html = html.replace(
  /<img id="hero-img" src="[^"]*"/,
  `<img id="hero-img" src="${data.hero}" fetchpriority="high" width="1600" height="900"`);
if (!html.includes('rel="preload" as="image"')) {
  html = html.replace('<link rel="stylesheet" href="assets/app.css',
    `<link rel="preload" as="image" href="${data.hero}" fetchpriority="high">\n` +
    '<link rel="stylesheet" href="assets/app.css');
}

writeFileSync(join(ROOT, 'index.html'), html);

/* Re-stamp the asset fingerprints, since app.js may have changed. */
const stamp = (p) => createHash('sha1').update(readFileSync(join(ROOT, p))).digest('hex').slice(0, 8);
const V = { 'assets/app.css': stamp('assets/app.css'), 'assets/app.js': stamp('assets/app.js') };
/* One stamp over both data files, written onto <html> so the script can put
   it on its fetches. A browser holding yesterday's data.json against today's
   prerendered markup makes the page disagree with itself: 55 cards in the
   HTML, 5 in the data, and the grid collapsing the moment anyone filters. */
const BUILD = createHash('sha1')
  .update(readFileSync(join(ROOT, 'assets/data.json')))
  .update(readFileSync(join(ROOT, 'assets/blog.json')))
  .digest('hex').slice(0, 8);

for (const page of ['index.html', 'listing.html', 'blog.html', 'post.html', 'contact.html', 'submit.html']) {
  let s = read(page);
  s = s.replace(/<html lang="en-ZA"(?: data-build="[0-9a-f]+")?>/,
                `<html lang="en-ZA" data-build="${BUILD}">`);
  for (const [asset, v] of Object.entries(V)) {
    s = s.replace(new RegExp(`${asset.replace('.', '\\.')}(\\?v=[0-9a-f]+)?(?=["'])`, 'g'), `${asset}?v=${v}`);
  }
  writeFileSync(join(ROOT, page), s);
}

const bytes = Buffer.byteLength(readFileSync(join(ROOT, 'index.html')));
console.log(`prerendered ${all.length} cards into the grid, ${proven.length} into the rail`);
console.log(`hero preloaded: ${data.hero}`);
console.log(`index.html is now ${(bytes / 1024).toFixed(0)} KB`);
console.log(`stamped css=${V['assets/app.css']} js=${V['assets/app.js']} data=${BUILD}`);
