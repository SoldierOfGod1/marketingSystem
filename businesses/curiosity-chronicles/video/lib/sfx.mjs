/**
 * Sound design: which effect plays when, worked out from the timeline alone.
 *
 *   - a whoosh when the scene changes (ask → explain → wow …),
 *   - a swish when the same scene moves to its next step (a new line of the script),
 *   - a soft pop, then a higher one, for each new picture within a line,
 *   - a tick for each countdown number,
 *   - a reward on the payoff: a coin on the answer and the counted total,
 *     a sparkle on the wow, a ding on the recap.
 *
 * Every effect sits well under Zuri (gain is dB against the voice, which is
 * never changed), and nothing is harsh: no hits, glitches or explosions.
 * The .wav files in video/assets/sfx are synthesized (ContentSkills'
 * library/_shared/sfx, numpy only, "can be shared freely"); only the audio
 * was copied, none of its code.
 *
 * No music bed: that library ships none (its music catalog is empty).
 */
export const SOUNDS = {
  pop: { file: 'pop.wav', gain: -16 },
  pop_hi: { file: 'pop_hi.wav', gain: -17 },
  whoosh: { file: 'whoosh.wav', gain: -19 },
  swish: { file: 'swish.wav', gain: -18 },
  tick: { file: 'tick.wav', gain: -13 },   // 45 ms long, so a touch louder to be heard at all
  coin: { file: 'coin.wav', gain: -16 },
  sparkle: { file: 'sparkle.wav', gain: -17 },
  ding: { file: 'ding.wav', gain: -15 },
};

/** The payoff of a scene, played as the scene arrives. */
const REWARD = { answer: 'coin', wow: 'sparkle', recap: 'ding' };
const FIRST = 0.05;    // the opening pop, just after the video starts
const AFTER = 0.12;    // a reward follows the whoosh rather than masking it
const END_GAP = 0.05;  // nothing starts in the last instant of the video

const cue = (sound, at) => ({ sound, at: +at.toFixed(3), gain: SOUNDS[sound].gain });

/** The one effect that marks a frame arriving. */
function arrival(f, prev, run) {
  if (!prev) return cue('pop', FIRST);
  if (prev.scene !== f.scene) return cue('whoosh', f.start);
  if (f.scene === 'countdown') return cue('tick', f.start);
  if (f.segment !== prev.segment) return cue('swish', f.start);
  return cue(run % 2 ? 'pop_hi' : 'pop', f.start);
}

/** The counting is done: every group lit. */
const counted = (f) => f.scene === 'count' && f.lit > 0 && f.lit === (f.groups ?? f.hens);

/**
 * The effects for a timeline of frames ({ scene, start, duration, segment, … }),
 * as [{ sound, at, gain }] in time order.
 */
export function cues(frames) {
  const end = frames.length ? frames.at(-1).start + frames.at(-1).duration : 0;
  let run = 0;
  const out = frames.flatMap((f, i) => {
    const prev = frames[i - 1];
    const sameLine = prev && prev.scene === f.scene && prev.segment === f.segment;
    run = sameLine ? run + 1 : 0;
    const moved = !prev || prev.scene !== f.scene;
    const first = arrival(f, prev, run);
    // The countdown's first number needs its tick as well as the whoosh.
    const tick = moved && prev && f.scene === 'countdown' ? [cue('tick', f.start + AFTER)] : [];
    const reward = moved && REWARD[f.scene] ? [cue(REWARD[f.scene], f.start + AFTER)]
      : counted(f) ? [cue('coin', f.start + AFTER)] : [];
    // The total replaces that frame's pop: one sound per moment.
    const own = counted(f) && !moved ? [] : [first];
    return [...own, ...tick, ...reward];
  });
  return out.filter((c) => c.at < end - END_GAP).sort((a, b) => a.at - b.at);
}

/** The effect files a list of cues needs, each once, in order of first use. */
export const soundFiles = (list) => [...new Set(list.map((c) => SOUNDS[c.sound].file))];

export const LOUDNESS = { I: -15, TP: -1.5, LRA: 11 };

/**
 * The ffmpeg graph that lays the effects under the voice (input 0; the
 * effects are inputs 1… in soundFiles order) and sets the loudness for
 * YouTube. Without `measured` it is the first, measuring pass of loudnorm;
 * with loudnorm's measurements it is the second, linear pass. Output [aout].
 */
export function soundtrackGraph(list, measured = null, rate = 48000) {
  const files = soundFiles(list);
  const chain = [`[0:a]aresample=${rate},aformat=sample_fmts=fltp:channel_layouts=mono[voice]`];
  files.forEach((file, j) => {
    const uses = list.map((c, k) => [c, k]).filter(([c]) => SOUNDS[c.sound].file === file);
    const outs = uses.map(([, k]) => `[s${k}]`).join('');
    chain.push(`[${j + 1}:a]aresample=${rate},aformat=sample_fmts=fltp:channel_layouts=mono,${uses.length > 1 ? `asplit=${uses.length}` : 'anull'}${outs}`);
  });
  list.forEach((c, k) => {
    const ms = Math.round(c.at * 1000);
    chain.push(`[s${k}]adelay=${ms}:all=1,volume=${c.gain}dB[c${k}]`);
  });
  const mixed = list.length
    ? `[voice]${list.map((_, k) => `[c${k}]`).join('')}amix=inputs=${list.length + 1}:normalize=0:duration=first:dropout_transition=0[mix]`
    : '[voice]anull[mix]';
  chain.push(mixed);
  const target = `I=${LOUDNESS.I}:TP=${LOUDNESS.TP}:LRA=${LOUDNESS.LRA}`;
  const norm = measured
    ? `loudnorm=${target}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}` +
      `:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true:print_format=summary`
    : `loudnorm=${target}:print_format=json`;
  chain.push(`[mix]${norm},aresample=${rate}[aout]`);
  return chain.join(';\n');
}

/** loudnorm's JSON report, from the end of ffmpeg's stderr. */
export function loudnormReport(stderr) {
  const at = stderr.lastIndexOf('{');
  if (at < 0) throw new Error('loudnorm printed no measurements');
  return JSON.parse(stderr.slice(at, stderr.indexOf('}', at) + 1));
}
