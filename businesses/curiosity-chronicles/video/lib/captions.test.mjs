import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POP, barePage, captionChain, captionInputs, captionsOf, layerPage, markPops, stillsList } from './captions.mjs';

const page = (...caps) => `<html><head></head><body>${caps.map((c) => `<div class="baloo cap" style="top:1px">${c}</div>`).join('')}<div class="baloo">label</div></body></html>`;

test('captions are the words marked "cap", in order', () => {
  assert.deepEqual(captionsOf(page('Think!', '3')), ['Think!', '3']);
  assert.deepEqual(captionsOf('<div class="baloo">label</div>'), []);
});

test('only the words that changed pop: "Think!" stays, the number pops', () => {
  const { html, popped } = markPops(page('Think!', '2'), page('Think!', '3'));
  assert.equal(popped, 1);
  assert.match(html, /class="baloo cap" style="top:1px">Think!/);
  assert.match(html, /class="baloo cap cap-pop" style="top:1px">2/);
});

test('the first frame pops all its words; an unchanged or empty caption never pops', () => {
  assert.equal(markPops(page('Why?')).popped, 1);
  assert.equal(markPops(page('Why?'), page('Why?')).popped, 0);
  assert.equal(markPops(page('', 'Count!'), page('x', 'Count!')).popped, 0);
});

test('the bare page hides the popping words; the layer shows only them, on clear', () => {
  const { html } = markPops(page('Why?'));
  assert.match(barePage(html), /\.cap-pop\{visibility:hidden!important\}<\/style><\/head>/);
  assert.match(layerPage(html), /background:transparent!important.*\.cap-pop,\.cap-pop \*\{visibility:visible!important\}/);
});

const FRAMES = [
  { png: 'frames/01.png', bare: 'frames/01-bare.png', layer: 'frames/01-cap.png', start: 0, duration: 2 },
  { png: 'frames/02.png', start: 2, duration: 1 },
  { png: 'frames/03.png', bare: 'frames/03-bare.png', layer: 'frames/03-cap.png', start: 3, duration: 0.3 },
];

test('a popping frame shows its bare still first, and the frame keeps its length', () => {
  const list = stillsList(FRAMES);
  const rows = [...list.matchAll(/file '([^']+)'\nduration ([\d.]+)/g)].map((m) => [m[1], +m[2]]);
  assert.deepEqual(rows.map((r) => r[0]), ['frames/01-bare.png', 'frames/01.png', 'frames/02.png', 'frames/03-bare.png', 'frames/03.png']);
  assert.equal(rows[0][1], POP);
  assert.equal(+(rows[0][1] + rows[1][1]).toFixed(3), 2);
  // A short frame pops in half its length.
  assert.equal(rows[3][1], 0.15);
  assert.ok(list.endsWith("file 'frames/03.png'\n"));
});

test('each caption layer is one input, laid over the video at its frame start', () => {
  const inputs = captionInputs(FRAMES, 30);
  assert.deepEqual(inputs.filter((a) => a.endsWith('-cap.png')), ['frames/01-cap.png', 'frames/03-cap.png']);
  const { chain, last } = captionChain(FRAMES, { first: 5, from: 'b0', scale: 2 });
  assert.equal(last, 'cv1');
  assert.match(chain[0], /^\[5:v\]format=rgba,fade=t=in.*alpha=1,setpts=PTS-STARTPTS\+0\.000\/TB\[cap0\]$/);
  assert.match(chain[1], /^\[b0\]\[cap0\]overlay=x=0:y='92\*/);
  assert.match(chain[3], /^\[cv0\]\[cap1\]overlay=.*clip\(\(t-3\.000\)\/0\.150/);
  assert.deepEqual(captionChain([{ start: 0, duration: 1 }], { first: 5, from: 'b0', scale: 2 }), { chain: [], last: 'b0' });
});
