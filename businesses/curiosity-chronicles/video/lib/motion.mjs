/**
 * Zuri, moving. Each still is drawn with only her branch; she is drawn once
 * as a cut-out (eye open, and eye closed for blinks), and ffmpeg places her
 * over the video frame by frame:
 *
 *   - a hop off the branch whenever the picture changes,
 *   - bouncing on the spot in the happy scenes (answer, your turn, review),
 *   - a slow sway, and a blink every few seconds.
 *
 * Moving one cut-out in ffmpeg costs seconds; drawing every 4K frame in
 * Chrome would cost the better part of an hour.
 */
import { page, zuri } from '../../brand/build.mjs';

/** Zuri's cut-out, in CSS px: drawn 440 wide with room around her to tilt. */
const DRAWN = 440, PAD = 70;
const SPRITE_W = DRAWN + 2 * PAD, SPRITE_H = Math.round((DRAWN * 200) / 220) + 2 * PAD;

/** Scenes where Zuri keeps bouncing rather than hopping once. */
const BOUNCY = new Set(['answer', 'challenge', 'find', 'review', 'letter', 'wow', 'share', 'ask']);
const HOP = 0.5;      // seconds in the air for the hop on arrival
const BOUNCE = 0.62;  // seconds per bounce in the happy scenes
const BLINK_EVERY = 3.3, BLINK = 0.13;

/** The cut-out page and the crop to take of it. */
export function spritePage(blink) {
  return {
    html: page(SPRITE_W, SPRITE_H, `<div style="position:absolute;left:${PAD}px;top:${PAD}px;width:${DRAWN}px">${zuri({ branch: false, blink })}</div>`),
    clip: { x: 0, y: 0, width: SPRITE_W, height: SPRITE_H },
  };
}

/** The data-zuri marker a scene leaves where Zuri sits, or null. */
export function zuriSlot(html) {
  const m = /data-zuri="(-?\d+),(-?\d+),(\d+),([01])"/.exec(html);
  return m ? { left: +m[1], top: +m[2], width: +m[3], flip: m[4] === '1' } : null;
}

const even = (n) => 2 * Math.round(n / 2);

/**
 * The filter graph: input 0 is the stills, 2 and 3 the open- and closed-eye
 * cut-outs. Returns the graph text; its output is [vout].
 */
export function motionGraph(timeline, { scale, fps, width, height }) {
  const slots = timeline.filter((f) => f.zuri);
  const base = `[0:v]scale=${width * scale}:${height * scale}:flags=lanczos,fps=${fps}`;
  if (!slots.length) return `${base},format=yuv420p[vout]`;

  const n = slots.length;
  const chain = [
    `${base}[v0]`,
    `[2:v]format=rgba,split=${n}${slots.map((_, i) => `[o${i}]`).join('')}`,
    `[3:v]format=rgba,split=${n}${slots.map((_, i) => `[c${i}]`).join('')}`,
  ];
  let last = 'v0';
  slots.forEach((f, i) => {
    const { left, top, width: w, flip } = f.zuri;
    const k = w / DRAWN;
    const sw = even(SPRITE_W * k * scale), sh = even(SPRITE_H * k * scale);
    const x = Math.round((left - PAD * k) * scale), y = Math.round((top - PAD * k) * scale);
    const S = f.start.toFixed(3), E = (f.start + f.duration).toFixed(3);
    const lift = Math.round(sh * (BOUNCY.has(f.scene) ? 0.22 : 0.3));

    // Height off the branch (0..1) and the lean that goes with it.
    const air = BOUNCY.has(f.scene)
      ? `abs(sin(PI*(t-${S})/${BOUNCE}))`
      : `sin(PI*clip((t-${S})/${HOP},0,1))`;
    const sway = `0.05*sin(2*PI*0.7*t+${i})`;
    const angle = `${sway}+${flip ? -0.14 : 0.14}*${air}`;
    const blink = `lt(mod(t+${(i * 0.9).toFixed(1)},${BLINK_EVERY}),${BLINK})`;
    // Each cut-out is cut to its scene, so it is scaled and turned only while
    // on screen; the blink is laid on the small cut-out, not on the 4K frame.
    const window = `trim=start=${S}:end=${E}`;
    chain.push(`[o${i}]${window}[ot${i}]`, `[c${i}]${window}[ct${i}]`);
    chain.push(`[ot${i}][ct${i}]overlay=enable='${blink}':eof_action=pass,` +
      `scale=${sw}:${sh}${flip ? ',hflip' : ''},rotate=a='${angle}':c=none[z${i}]`);
    chain.push(`[${last}][z${i}]overlay=x=${x}:y='${y}-${lift}*${air}':eval=frame:eof_action=pass:repeatlast=0[v${i + 1}]`);
    last = `v${i + 1}`;
  });
  chain.push(`[${last}]format=yuv420p[vout]`);
  return chain.join(';\n');
}
