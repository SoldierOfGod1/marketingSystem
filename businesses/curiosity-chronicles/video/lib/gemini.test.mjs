import assert from 'node:assert/strict';
import { test } from 'node:test';
import { longestReading } from './gemini.mjs';

test('a four-word line read in ~25 s (the December fault) is over the limit', () => {
  assert.ok(25 > longestReading('Learn something new tomorrow!'));
});

test('good November readings stay under the limit', () => {
  // whole-script requests, lines joined with " <long pause> "
  const join = (n, words) => Array.from({ length: n }, () => 'word '.repeat(words).trim()).join(' <long pause> ');
  assert.ok(35.5 < longestReading(join(9, 5)));   // letter-d: 49 words, 35.5 s
  assert.ok(252 < longestReading(join(30, 17)));  // big questions: 507 words, 252 s
  assert.ok(6 > 0 && 6 <= longestReading('Guh... guh... guitar!'));
});
