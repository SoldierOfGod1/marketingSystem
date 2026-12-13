/**
 * Makes one Short from its script file, for approval. Never uploads.
 *
 *     node video/make.mjs w1-mon-chickens                  one voice request per Short
 *     node video/make.mjs w1-mon-chickens --line-by-line   one per line, if the split fails
 *     node video/make.mjs w1-mon-chickens --draft          layout check: no API calls, silent,
 *                                                          timings estimated, pictures stubbed
 *
 * 1. Zuri speaks each line (Gemini TTS, cached), which fixes the timing.
 * 2. The explainer pictures are drawn (Gemini image, cached).
 * 3. Every frame is rendered from the scene layouts with Chrome, Zuri apart
 *    as a cut-out; ffmpeg makes her hop, bounce, blink and talk along with
 *    the voice (lib/motion.mjs, lib/speech.mjs).
 *    New captions pop in rather than appear (lib/captions.mjs).
 * 4. Soft sound effects go under the voice (lib/sfx.mjs) and the loudness is
 *    set for YouTube, in soundtrack.wav.
 * 5. Out come voice.wav, soundtrack.wav, a browser preview, and — when ffmpeg
 *    is installed — the finished 4K (2160×3840) MP4.
 *
 * Everything lands in video/out/<slug>/.
 *
 * A script with "format": "wide" is a long video: 16:9 (3840×2160), its
 * voice recorded a part (chapter) at a time, with chapters.json for the
 * YouTube description and a thumbnail.jpg.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { barePage, captionInputs, layerPage, markPops, stillsList } from './lib/captions.mjs';
import { openRenderer } from './lib/chrome.mjs';
import { withDrawn } from './lib/drawn.mjs';
import { picture, speak, speakAll, wav } from './lib/gemini.mjs';
import { motionGraph, spritePage, zuriSlot } from './lib/motion.mjs';
import { cues, loudnormReport, soundFiles, soundtrackGraph } from './lib/sfx.mjs';
import { speechSpans } from './lib/speech.mjs';
import { SCENES } from './scenes.mjs';
import { SCENES_WIDE } from './scenes-wide.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// A 1×1 cream pixel stands in for a picture in drafts.
const PLACEHOLDER = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4/+M5AAWkAoqWcc+oAAAAAElFTkSuQmCC', 'base64');
const LEAD_IN = 0.2;   // seconds of silence before Zuri's first word
const GAP = 0.35;      // between lines
// Zuri records at ~128 words a minute; young children follow closer to 115.
// Each line is stretched to this pace after recording (pitch kept), so cached
// voice lines stay valid and a rebuild costs no Gemini requests.
const PACE = 0.9;
const FPS = 30;
// Scenes are laid out at 1080×1920 and rendered at twice the pixels: a 4K
// (2160×3840) Short, so YouTube keeps a 4K stream of it.
const SCALE = 2;
const X264 = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-profile:v', 'high', '-level', '5.2'];
const AAC = ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000'];
const SPRITES = ['zuri.png', 'zuri-blink.png', 'zuri-talk.png'].flatMap((png) => ['-loop', '1', '-framerate', String(FPS), '-i', png]);
// One ffmpeg graph over a long video holds 4K frames in memory until each
// later cut-out starts, and runs out; a section at a time stays small.
const SECTION = 6;     // stills per encoded section

const slug = process.argv[2];
if (!slug) throw new Error('usage: node video/make.mjs <short-slug>');
const script = JSON.parse(readFileSync(join(HERE, 'shorts', `${slug}.json`), 'utf8'));
// A translation shares the pictures of the video it came from.
const PICTURES = script.basedOn ?? slug;
const short = withDrawn(script, PICTURES, (file) => existsSync(join(HERE, 'pictures', file)));
// Scenes are written in English; a translation swaps the words they draw.
const localise = (html) => Object.entries(short.words ?? {}).reduce((page, [en, word]) => page.replaceAll(en, word), html);
const ZURI = JSON.parse(readFileSync(join(HERE, 'zuri-voice.json'), 'utf8'));
// From December 2026 the voice model read any style text aloud before the line
// ("Cheerful, playful and bubbly…" opened every Short), so it gets the words alone;
// her character lives in the designed voice. ZURI_STYLE=1 puts the style back, to test.
const VOICE = process.env.ZURI_STYLE !== '1' ? { ...ZURI, style: '' }
  : short.voiceStyle
    ? { ...ZURI, style: `${ZURI.style.replace(/:\s*$/, '.')}${short.voiceStyle} Read this aloud:` }
    : ZURI;
const WIDE = short.format === 'wide';
const [W, H] = WIDE ? [1920, 1080] : [1080, 1920];
const LAYOUTS = WIDE ? SCENES_WIDE : SCENES;
const DRAFT = process.argv.includes('--draft');
const OUT = join(HERE, 'out', slug);
rmSync(join(OUT, 'frames'), { recursive: true, force: true });
mkdirSync(join(OUT, 'frames'), { recursive: true });

const ffmpeg = findFfmpeg();

console.log('1/4 voice');
const says = short.segments.map((s) => s.say);
const lines = DRAFT ? says.map(estimate)
  : (process.argv.includes('--line-by-line') ? await inTurn(says, (t) => speak(t, VOICE))
  : await byPart(short.segments, (texts) => speakAll(texts, VOICE))).map(relaxed);
lines.forEach((line, i) => console.log(`  ${i + 1}. ${line.seconds.toFixed(1)}s  ${says[i]}`));

console.log('2/4 pictures');
for (const [name, { prompt, aspect }] of Object.entries(short.pictures ?? {})) {
  const file = join(OUT, `pic-${name}.png`);
  // A picture made by hand (in the Gemini app, say) and checked by eye wins
  // over the API: video/pictures/<slug>-<name>.png.
  const supplied = join(HERE, 'pictures', `${PICTURES}-${name}.png`);
  if (existsSync(supplied)) writeFileSync(file, readFileSync(supplied));
  else if (DRAFT) { if (!existsSync(file)) writeFileSync(file, PLACEHOLDER); }
  else writeFileSync(file, await picture(prompt, aspect));
  console.log(`  pic-${name}.png`);
}

console.log('3/4 frames');
const rate = lines[0].rate;
const silence = (s) => Buffer.alloc(Math.round(s * rate) * 2);
const audio = [silence(LEAD_IN)];
const timeline = [];
const speech = [];
let clock = LEAD_IN;
const chapters = [];
for (const [i, seg] of short.segments.entries()) {
  if (seg.chapter) chapters.push({ at: chapters.length ? clock : 0, title: seg.chapter });
  speech.push(...speechSpans(lines[i].pcm, rate, clock));
  const span = lines[i].seconds + (i === short.segments.length - 1 ? seg.hold ?? 1 : GAP);
  const shares = seg.frames.map((f) => f.share ?? 1);
  const whole = shares.reduce((a, b) => a + b, 0);
  // The first frame of the Short also covers the lead-in.
  let start = i === 0 ? 0 : clock;
  for (const [k, f] of seg.frames.entries()) {
    const duration = (span * shares[k]) / whole + (i === 0 && k === 0 ? LEAD_IN : 0);
    timeline.push({ ...f, segment: i, start, duration });
    start += duration;
  }
  audio.push(lines[i].pcm, silence(span - lines[i].seconds));
  clock += span;
}
writeFileSync(join(OUT, 'voice.wav'), wav(Buffer.concat(audio), rate));

const renderer = await openRenderer(W, H, SCALE);
try {
  // Zuri's cut-outs — plain, blinking, talking; ffmpeg moves her over the stills.
  for (const [name, look] of [['zuri', {}], ['zuri-blink', { blink: true }], ['zuri-talk', { talk: true }]]) {
    const { html, clip } = spritePage(look);
    writeFileSync(join(OUT, `${name}.html`), html);
    writeFileSync(join(OUT, `${name}.png`), await renderer.shoot(join(OUT, `${name}.html`), clip));
  }
  let before = '';
  for (const [n, f] of timeline.entries()) {
    const name = String(n + 1).padStart(2, '0');
    const drawn = localise(LAYOUTS[f.scene]({ subject: short.subject, ...f, picture: f.picture && `../pic-${f.picture}.png` }));
    const { html, popped } = markPops(drawn, before);
    before = drawn;
    f.zuri = zuriSlot(html);
    f.png = await shootTo(renderer, name, html);
    // New words are drawn again apart from their frame, so ffmpeg can pop them in.
    if (popped && !DRAFT) {
      f.bare = await shootTo(renderer, `${name}-bare`, barePage(html));
      f.layer = await shootTo(renderer, `${name}-cap`, layerPage(html));
    }
    console.log(`  ${name}.png  ${f.scene}  ${f.start.toFixed(2)}s +${f.duration.toFixed(2)}s${f.layer ? '  (captions pop)' : ''}`);
  }
  if (WIDE) {
    const first = short.segments[0].frames[0];
    writeFileSync(join(OUT, 'thumbnail.html'), SCENES_WIDE.thumbnail({ subject: short.subject, ...first, ...(short.thumbnail ?? {}) }));
    writeFileSync(join(OUT, 'thumbnail.png'), await renderer.shoot(join(OUT, 'thumbnail.html')));
  }
} finally {
  await renderer.close();
}

console.log('4/4 output');
if (ffmpeg) soundtrack(ffmpeg, timeline);
const total = timeline.at(-1).start + timeline.at(-1).duration;
writeFileSync(join(OUT, 'timeline.json'), JSON.stringify({ slug, seconds: total, frames: timeline }, null, 1));
writeFileSync(join(OUT, 'preview.html'), preview(short, timeline));
console.log(`  preview.html  (${total.toFixed(1)}s)`);
// YouTube ignores a chapter under ten seconds; the closing one can be that short.
if (chapters.length && total - chapters.at(-1).at < 10) chapters.pop();
if (chapters.length) {
  writeFileSync(join(OUT, 'chapters.json'), JSON.stringify(chapters, null, 1));
  chapters.forEach((c) => console.log(`  chapter ${c.at.toFixed(0)}s  ${c.title}`));
}

if (!ffmpeg) {
  console.log('  ffmpeg not installed: open preview.html to watch; the MP4 is made once ffmpeg is in place.');
} else {
  // The concat demuxer reads each still for its duration; the last one is
  // listed twice or its duration is ignored.
  writeFileSync(join(OUT, 'frames.txt'), stillsList(timeline));
  writeFileSync(join(OUT, 'motion.txt'), motionGraph(timeline, { scale: SCALE, fps: FPS, width: W, height: H, speech }));
  // YouTube takes thumbnails up to 2 MB; a 1280×720 JPEG is well inside it.
  if (WIDE && spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', 'thumbnail.png', '-vf', 'scale=1280:720:flags=lanczos', '-q:v', '3', 'thumbnail.jpg'], { cwd: OUT }).status !== 0) {
    throw new Error('ffmpeg could not make the thumbnail');
  }
  if (WIDE) encodeInSections(ffmpeg, timeline, speech);
  else {
    const run = spawnSync(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'frames.txt', '-i', 'soundtrack.wav',
      ...SPRITES, ...captionInputs(timeline, FPS), '-/filter_complex', 'motion.txt', '-map', '[vout]', '-map', '1:a',
      ...X264, ...AAC, '-shortest', '-movflags', '+faststart', `${slug}.mp4`,
    ], { cwd: OUT, stdio: 'inherit' });
    if (run.status !== 0) throw new Error('ffmpeg failed');
  }
  console.log(`  ${slug}.mp4`);
}
// Headless Chrome can keep a handle open after it is told to close; the work
// is done, so do not wait on it.
process.exit(0);

/**
 * Encodes a long video a section at a time, then joins them under the voice.
 * Section lengths come from whole frame numbers, so the picture cannot drift
 * from the voice. Inputs match the one-pass build: 1 is a stand-in for the
 * voice so motionGraph's cut-outs stay inputs 2, 3 and 4.
 */
function encodeInSections(ffmpeg, timeline, speech) {
  const sections = Array.from({ length: Math.ceil(timeline.length / SECTION) }, (_, i) => timeline.slice(i * SECTION, (i + 1) * SECTION));
  const parts = sections.map((frames, i) => {
    const base = frames[0].start;
    const end = frames.at(-1).start + frames.at(-1).duration;
    const count = Math.round(end * FPS) - Math.round(base * FPS);
    const rebased = frames.map((f) => ({ ...f, start: f.start - base }));
    // The section's clock starts at zero, so the speaking stretches move with it.
    const said = speech.filter(([a, b]) => b > base && a < end).map(([a, b]) => [a - base, b - base]);
    const [list, graph, part] = [`part-${i}.txt`, `part-${i}-motion.txt`, `part-${i}.mp4`];
    writeFileSync(join(OUT, list), stillsList(rebased));
    writeFileSync(join(OUT, graph), motionGraph(rebased, { scale: SCALE, fps: FPS, width: W, height: H, speech: said }));
    const run = spawnSync(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list,
      '-f', 'lavfi', '-i', 'anullsrc', ...SPRITES, ...captionInputs(rebased, FPS), '-/filter_complex', graph, '-map', '[vout]',
      ...X264, '-frames:v', String(count), part,
    ], { cwd: OUT, stdio: 'inherit' });
    if (run.status !== 0) throw new Error(`ffmpeg failed on section ${i + 1} of ${sections.length}`);
    console.log(`  section ${i + 1}/${sections.length}  ${count} frames`);
    return part;
  });
  writeFileSync(join(OUT, 'parts.txt'), parts.map((p) => `file '${p}'`).join('\n') + '\n');
  const joined = spawnSync(ffmpeg, [
    '-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'parts.txt', '-i', 'soundtrack.wav',
    '-map', '0:v', '-map', '1:a', '-c:v', 'copy', ...AAC, '-shortest', '-movflags', '+faststart', `${slug}.mp4`,
  ], { cwd: OUT, stdio: 'inherit' });
  if (joined.status !== 0) throw new Error('ffmpeg could not join the sections');
  parts.forEach((p, i) => [p, `part-${i}.txt`, `part-${i}-motion.txt`].forEach((f) => rmSync(join(OUT, f))));
  rmSync(join(OUT, 'parts.txt'));
}

/** Writes a page to frames/ and its PNG beside it; returns the PNG's path from OUT. */
async function shootTo(renderer, name, html) {
  writeFileSync(join(OUT, 'frames', `${name}.html`), html);
  writeFileSync(join(OUT, 'frames', `${name}.png`), await renderer.shoot(join(OUT, 'frames', `${name}.html`)));
  return `frames/${name}.png`;
}

/**
 * The voice with the sound effects under it, at YouTube's loudness:
 * soundtrack.wav. loudnorm runs twice, once to measure and once to apply a
 * single steady gain, so Zuri's voice is never pumped. voice.wav is kept as is.
 */
function soundtrack(ffmpeg, timeline) {
  const list = cues(timeline);
  writeFileSync(join(OUT, 'sfx.json'), JSON.stringify(list, null, 1));
  const inputs = ['-i', 'voice.wav', ...soundFiles(list).flatMap((f) => ['-i', join(HERE, 'assets', 'sfx', f)])];
  const pass = (graph, output) => {
    writeFileSync(join(OUT, 'soundtrack.txt'), graph);
    const run = spawnSync(ffmpeg, ['-hide_banner', '-nostats', '-y', ...inputs, '-/filter_complex', 'soundtrack.txt', '-map', '[aout]', ...output],
      { cwd: OUT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (run.status !== 0) throw new Error(`ffmpeg could not mix the soundtrack: ${run.stderr.slice(-400)}`);
    return run.stderr;
  };
  const measured = loudnormReport(pass(soundtrackGraph(list), ['-f', 'null', '-']));
  pass(soundtrackGraph(list, measured), ['-c:a', 'pcm_s16le', 'soundtrack.wav']);
  rmSync(join(OUT, 'soundtrack.txt'));
  console.log(`  soundtrack.wav  ${list.length} effects; the mix measured ${measured.input_i} LUFS before levelling`);
}

/** Draft timing: about 15 characters a second, Zuri's pace in the voice tests, at PACE. */
function estimate(text) {
  const rate = 24000, seconds = Math.max(1, text.length / (15 * PACE));
  return { pcm: Buffer.alloc(Math.round(seconds * rate) * 2), rate, seconds };
}

/**
 * Stretches a recorded line to PACE with ffmpeg's atempo filter, which keeps
 * Zuri's pitch. Without ffmpeg the line plays as recorded — the same machines
 * that cannot slow a line cannot encode a video either.
 */
function relaxed(line) {
  if (PACE === 1 || !ffmpeg) return line;
  const run = spawnSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-f', 's16le', '-ar', String(line.rate), '-ac', '1', '-i', 'pipe:0',
    '-filter:a', `atempo=${PACE}`, '-f', 's16le', 'pipe:1',
  ], { input: line.pcm, maxBuffer: 256 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(`ffmpeg could not slow a voice line: ${run.stderr}`);
  return { ...line, pcm: run.stdout, seconds: run.stdout.length / 2 / line.rate };
}

/** One voice request per part: a long video's chapters are recorded apart. */
async function byPart(segments, speakGroup) {
  const groups = [];
  for (const seg of segments) {
    const last = groups.at(-1);
    if (last && last.part === (seg.part ?? 0)) last.texts.push(seg.say);
    else groups.push({ part: seg.part ?? 0, texts: [seg.say] });
  }
  return (await inTurn(groups, (g) => speakGroup(g.texts))).flat();
}

async function inTurn(items, fn) {
  const out = [];
  for (const item of items) out.push(await fn(item));
  return out;
}

function findFfmpeg() {
  // winget installs Gyan.FFmpeg under Packages/<id>/ffmpeg-<version>/bin and
  // only adds it to PATH for shells opened afterwards.
  const packages = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
  const gyan = packages && existsSync(packages) ? readdirSync(packages).filter((d) => d.startsWith('Gyan.FFmpeg'))
    .flatMap((d) => readdirSync(join(packages, d)).map((v) => join(packages, d, v, 'bin', 'ffmpeg.exe'))) : [];
  const candidates = [process.env.FFMPEG, ...gyan, 'ffmpeg',
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe')];
  return candidates.find((c) => c && (existsSync(c) || spawnSync(c, ['-version']).status === 0));
}

function preview(short, frames) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${short.slug} preview</title>
<style>body{margin:0;background:#1D2B53;color:#FFF6E5;font:16px Nunito,system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;gap:12px;padding:16px}
img{${WIDE ? 'width:min(92vw,1280px);aspect-ratio:16/9' : 'height:min(80vh,960px);aspect-ratio:9/16'};border-radius:18px;background:#000}h1{font-size:18px;margin:0;text-align:center}</style></head>
<body><h1>${short.title}</h1><img id="f" src="${frames[0].png}"><audio id="a" src="${existsSync(join(OUT, 'soundtrack.wav')) ? 'soundtrack' : 'voice'}.wav" controls></audio>
<p>Press play. Approval preview only: the frames and voice of the finished Short.</p>
<script>const F=${JSON.stringify(frames.map(({ png, start }) => ({ png, start })))},img=document.getElementById('f'),a=document.getElementById('a');
F.forEach(f=>{new Image().src=f.png});
(function tick(){const t=a.currentTime;let cur=F[0];for(const f of F)if(f.start<=t)cur=f;if(!img.src.endsWith(cur.png))img.src=cur.png;requestAnimationFrame(tick)})();</script>
</body></html>`;
}
