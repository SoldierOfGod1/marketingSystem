import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SOUNDS, cues, loudnormReport, soundFiles, soundtrackGraph } from './sfx.mjs';

// An explainer: the question, two pictures in one line, the next step, the wow, the recap, the end card.
const EXPLAINER = [
  { scene: 'ask', segment: 0, start: 0, duration: 3 },
  { scene: 'explain', segment: 1, start: 3, duration: 2 },
  { scene: 'explain', segment: 1, start: 5, duration: 2 },
  { scene: 'explain', segment: 1, start: 7, duration: 2 },
  { scene: 'explain', segment: 2, start: 9, duration: 2 },
  { scene: 'wow', segment: 3, start: 11, duration: 2 },
  { scene: 'wow', segment: 3, start: 13, duration: 2 },
  { scene: 'recap', segment: 4, start: 15, duration: 3 },
  { scene: 'end', segment: 5, start: 18, duration: 2 },
];

// A groups lesson: the countdown and counting up to the total.
const GROUPS = [
  { scene: 'hook', segment: 0, start: 0, duration: 3 },
  { scene: 'countdown', segment: 1, n: 3, start: 3, duration: 1 },
  { scene: 'countdown', segment: 1, n: 2, start: 4, duration: 1 },
  { scene: 'countdown', segment: 1, n: 1, start: 5, duration: 1 },
  { scene: 'count', segment: 2, groups: 2, lit: 0, start: 6, duration: 1 },
  { scene: 'count', segment: 2, groups: 2, lit: 1, start: 7, duration: 1 },
  { scene: 'count', segment: 2, groups: 2, lit: 2, start: 8, duration: 1 },
  { scene: 'answer', segment: 3, start: 9, duration: 3 },
];

const at = (list, sound) => list.filter((c) => c.sound === sound).map((c) => c.at);

test('a scene change whooshes, a new step swishes, a new picture pops', () => {
  const list = cues(EXPLAINER);
  assert.deepEqual(at(list, 'whoosh'), [3, 11, 15, 18]);
  assert.deepEqual(at(list, 'swish'), [9]);
  assert.deepEqual(at(list, 'pop'), [0.05, 7]);
  assert.deepEqual(at(list, 'pop_hi'), [5, 13]);
});

test('the payoff follows its whoosh: sparkle on the wow, ding on the recap', () => {
  const list = cues(EXPLAINER);
  assert.deepEqual(at(list, 'sparkle'), [11.12]);
  assert.deepEqual(at(list, 'ding'), [15.12]);
});

test('each countdown number ticks, and the counted total and the answer earn a coin', () => {
  const list = cues(GROUPS);
  assert.deepEqual(at(list, 'tick'), [3.12, 4, 5]);
  assert.deepEqual(at(list, 'coin'), [8.12, 9.12]);
  // The total's coin replaces its pop: one sound for that moment.
  assert.equal(list.filter((c) => c.at === 8).length, 0);
});

test('cues are in time order, every one quiet under the voice, none at the very end', () => {
  for (const frames of [EXPLAINER, GROUPS]) {
    const list = cues(frames);
    const end = frames.at(-1).start + frames.at(-1).duration;
    assert.deepEqual(list.map((c) => c.at), [...list.map((c) => c.at)].sort((a, b) => a - b));
    list.forEach((c) => {
      assert.ok(c.gain <= -12 && c.gain >= -20, `${c.sound} at ${c.gain} dB`);
      assert.ok(c.at < end);
    });
  }
  assert.deepEqual(cues([]), []);
});

test('nothing harsh is in the kit', () => {
  const harsh = /explosion|glitch|impact|punch|siren|trailer|reject/;
  Object.values(SOUNDS).forEach(({ file }) => assert.doesNotMatch(file, harsh));
});

test('the soundtrack graph feeds each effect once, delayed and turned down, into one mix', () => {
  const list = [{ sound: 'pop', at: 0.05, gain: -16 }, { sound: 'whoosh', at: 3, gain: -19 }, { sound: 'pop', at: 7, gain: -16 }];
  assert.deepEqual(soundFiles(list), ['pop.wav', 'whoosh.wav']);
  const graph = soundtrackGraph(list);
  assert.match(graph, /\[1:a\].*asplit=2\[s0\]\[s2\]/);
  assert.match(graph, /\[2:a\].*anull\[s1\]/);
  assert.match(graph, /\[s1\]adelay=3000:all=1,volume=-19dB\[c1\]/);
  assert.match(graph, /amix=inputs=4:normalize=0:duration=first/);
  assert.match(graph, /loudnorm=I=-15:TP=-1.5:LRA=11:print_format=json/);
  const second = soundtrackGraph(list, { input_i: '-20.1', input_tp: '-3.0', input_lra: '4.0', input_thresh: '-30.5', target_offset: '0.2' });
  assert.match(second, /measured_I=-20.1:.*linear=true/);
  assert.match(soundtrackGraph([]), /\[voice\]anull\[mix\]/);
});

test('loudnorm measurements are read from the end of its report', () => {
  const stderr = 'noise {not json\n[Parsed_loudnorm_1 @ 0]\n{\n\t"input_i" : "-18.0",\n\t"input_tp" : "-1.0"\n}\n';
  assert.equal(loudnormReport(stderr).input_i, '-18.0');
  assert.throws(() => loudnormReport('no report'));
});
