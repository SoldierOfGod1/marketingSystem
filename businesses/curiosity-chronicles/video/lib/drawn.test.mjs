import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withDrawn } from './drawn.mjs';

const SHORT = {
  pictures: { chickens: { prompt: 'three chickens', aspect: '1:1' } },
  segments: [
    { say: 'Why?', frames: [{ scene: 'ask', emoji: '🍃' }] },
    { say: 'Because.', frames: [{ scene: 'explain', emoji: '☀️' }, { scene: 'explain', emoji: '💧' }] },
    { say: 'The end.', frames: [{ scene: 'recap', answer: 'Done.' }] },
  ],
};

test('a supplied picture replaces only the frame it is named for', () => {
  const out = withDrawn(SHORT, 'leaves', (file) => file === 'leaves-s1-1.png');
  assert.equal(out.segments[1].frames[1].picture, 's1-1');
  assert.equal(out.segments[1].frames[0].picture, undefined);
  assert.equal(out.segments[0].frames[0].picture, undefined);
  assert.deepEqual(Object.keys(out.pictures), ['chickens', 's1-1']);
});

test('without supplied pictures the emoji stay, and nothing is changed in place', () => {
  const before = structuredClone(SHORT);
  const out = withDrawn(SHORT, 'leaves', () => false);
  assert.deepEqual(out, SHORT);
  withDrawn(SHORT, 'leaves', () => true);
  assert.deepEqual(SHORT, before);
});

test('a frame with no emoji never takes a picture', () => {
  const out = withDrawn(SHORT, 'leaves', () => true);
  assert.equal(out.segments[2].frames[0].picture, undefined);
});
