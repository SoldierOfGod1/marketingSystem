/**
 * Where a voice line is actually speaking: the loud stretches of its PCM, as
 * [start, end] seconds. Zuri's mouth moves inside these and rests in the
 * pauses between words. TTS audio is clean, so a loudness gate set from the
 * line's own peak is enough — no phonemes needed for a cartoon flap.
 */
const WINDOW = 0.05;   // seconds per loudness reading
const FLOOR = 0.085;   // speech is anything above this share of the line's peak
const QUIET = 260;     // ...and above this outright, so silence stays silent
const JOIN = 0.18;     // pauses shorter than this stay one stretch
const LEAST = 0.09;    // stretches shorter than this are noise, not words

/**
 * The speaking stretches of a mono s16le buffer, shifted by `offset` so they
 * land where the line sits on the video's clock.
 */
export function speechSpans(pcm, rate, offset = 0) {
  const per = Math.max(1, Math.round(rate * WINDOW));
  const count = Math.floor(pcm.length / 2 / per);
  const loud = Array.from({ length: count }, (_, w) => {
    let sum = 0;
    for (let i = 0; i < per; i++) {
      const s = pcm.readInt16LE((w * per + i) * 2);
      sum += s * s;
    }
    return Math.sqrt(sum / per);
  });
  const gate = Math.max(QUIET, Math.max(...loud, 0) * FLOOR);

  const spans = [];
  for (const [w, level] of loud.entries()) {
    if (level < gate) continue;
    const [start, end] = [w * WINDOW, (w + 1) * WINDOW];
    const last = spans.at(-1);
    if (last && start - last[1] < JOIN) spans[spans.length - 1] = [last[0], end];
    else spans.push([start, end]);
  }
  return spans
    .filter(([start, end]) => end - start >= LEAST)
    .map(([start, end]) => [offset + start, offset + end]);
}
