/**
 * Captions that pop in. A scene marks its words with class "cap"; when a
 * frame's words differ from the frame before, those words are drawn twice
 * more by Chrome:
 *
 *   - the frame without them (the "bare" still), shown for the first POP seconds,
 *   - the words alone on a transparent layer, which ffmpeg slides up into
 *     place with a little overshoot while it fades in.
 *
 * After POP seconds the ordinary still takes over, words and all, so the
 * rest of the frame is exactly what it always was. Words that stay the same
 * from frame to frame ("Think!" over a countdown) do not pop again.
 */
export const POP = 0.26;       // seconds for a caption to land
const RISE = 46;               // CSS px it slides up from
const FADE = 0.6;              // share of POP spent fading in
const OVERLAP = 2;             // frames the layer outlasts the bare still, so no frame shows neither

const CAP = /<div class="([^"]*\bcap\b[^"]*)"([^>]*)>([\s\S]*?)<\/div>/g;

/** The text of each caption on a page, in order. */
export function captionsOf(html) {
  return [...html.matchAll(CAP)].map((m) => m[3].trim());
}

/**
 * The page with the captions that are new since `before` marked "cap-pop",
 * and how many there are. The n-th caption is compared with the n-th
 * caption of the frame before.
 */
export function markPops(html, before = '') {
  const old = before ? captionsOf(before) : [];
  let n = 0, popped = 0;
  const marked = html.replace(CAP, (whole, cls, rest, inner) => {
    const text = inner.trim(), was = old[n++];
    const fresh = text !== '' && text !== was;
    if (!fresh) return whole;
    popped++;
    return `<div class="${cls} cap-pop"${rest}>${inner}</div>`;
  });
  return { html: marked, popped };
}

const withStyle = (html, css) => html.replace('</head>', `<style>${css}</style></head>`);

/** The frame with its popping captions left out. */
export const barePage = (html) => withStyle(html, '.cap-pop{visibility:hidden!important}');

/** Only the popping captions, on a transparent page. */
export const layerPage = (html) => withStyle(html,
  'html,body{background:transparent!important}*{visibility:hidden!important}.cap-pop,.cap-pop *{visibility:visible!important}');

/**
 * The concat list of stills: a frame whose captions pop shows its bare still
 * for POP seconds first. The last still is listed twice or the concat
 * demuxer ignores its duration.
 */
export function stillsList(frames) {
  const rows = frames.flatMap((f) => {
    const pop = popFor(f);
    return f.bare
      ? [[f.bare, pop], [f.png, f.duration - pop]]
      : [[f.png, f.duration]];
  });
  return rows.map(([png, d]) => `file '${png}'\nduration ${d.toFixed(3)}`).join('\n') + `\nfile '${rows.at(-1)[0]}'\n`;
}

/** A short frame pops faster, so its bare still never fills it. */
const popFor = (f) => Math.min(POP, f.duration / 2);

/** The ffmpeg inputs for the caption layers of these frames, in order. */
export function captionInputs(frames, fps) {
  return frames.filter((f) => f.layer).flatMap((f) => [
    '-loop', '1', '-framerate', String(fps), '-t', (popFor(f) + OVERLAP / fps).toFixed(3), '-i', f.layer,
  ]);
}

/**
 * The filter steps that lay each caption layer over the video from [from],
 * inputs numbered from `first`. Returns { chain, last } — the label of the
 * video with the captions on.
 */
export function captionChain(frames, { first, from, scale }) {
  const chain = [];
  let last = from;
  frames.filter((f) => f.layer).forEach((f, i) => {
    const d = popFor(f), S = f.start.toFixed(3);
    // easeOutBack: up past its place by a few pixels, then settles.
    const p = `clip((t-${S})/${d.toFixed(3)},0,1)`;
    const ease = `(1+2.70158*pow(${p}-1,3)+1.70158*pow(${p}-1,2))`;
    chain.push(`[${first + i}:v]format=rgba,fade=t=in:st=0:d=${(d * FADE).toFixed(3)}:alpha=1,setpts=PTS-STARTPTS+${S}/TB[cap${i}]`);
    chain.push(`[${last}][cap${i}]overlay=x=0:y='${RISE * scale}*(1-${ease})':eval=frame:eof_action=pass:repeatlast=0[cv${i}]`);
    last = `cv${i}`;
  });
  return { chain, last };
}
