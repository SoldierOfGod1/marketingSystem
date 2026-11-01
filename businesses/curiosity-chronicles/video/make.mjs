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
 *    as a cut-out; ffmpeg makes her hop, bounce and blink (lib/motion.mjs).
 * 4. Out come voice.wav, a browser preview, and — when ffmpeg is installed —
 *    the finished 4K (2160×3840) MP4.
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
import { openRenderer } from './lib/chrome.mjs';
import { picture, speak, speakAll, wav } from './lib/gemini.mjs';
import { motionGraph, spritePage, zuriSlot } from './lib/motion.mjs';
import { SCENES } from './scenes.mjs';
import { SCENES_WIDE } from './scenes-wide.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// A 1×1 cream pixel stands in for a picture in drafts.
const PLACEHOLDER = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4/+M5AAWkAoqWcc+oAAAAAElFTkSuQmCC', 'base64');
const LEAD_IN = 0.2;   // seconds of silence before Zuri's first word
const GAP = 0.35;      // between lines
const FPS = 30;
// Scenes are laid out at 1080×1920 and rendered at twice the pixels: a 4K
// (2160×3840) Short, so YouTube keeps a 4K stream of it.
const SCALE = 2;
const X264 = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-profile:v', 'high', '-level', '5.2'];
const AAC = ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000'];
const SPRITES = ['zuri.png', 'zuri-blink.png'].flatMap((png) => ['-loop', '1', '-framerate', String(FPS), '-i', png]);
// One ffmpeg graph over a long video holds 4K frames in memory until each
// later cut-out starts, and runs out; a section at a time stays small.
const SECTION = 6;     // stills per encoded section

const slug = process.argv[2];
if (!slug) throw new Error('usage: node video/make.mjs <short-slug>');
const short = JSON.parse(readFileSync(join(HERE, 'shorts', `${slug}.json`), 'utf8'));
const ZURI = JSON.parse(readFileSync(join(HERE, 'zuri-voice.json'), 'utf8'));
// A Short can add to Zuri's style: a phonics Short tells her "buh" is a sound.
// Her style ends "…a little slow:", so the extra note goes before the colon.
const VOICE = short.voiceStyle
  ? { ...ZURI, style: `${ZURI.style.replace(/:\s*$/, '.')}${short.voiceStyle} Read this aloud:` }
  : ZURI;
const WIDE = short.format === 'wide';
const [W, H] = WIDE ? [1920, 1080] : [1080, 1920];
const LAYOUTS = WIDE ? SCENES_WIDE : SCENES;
const DRAFT = process.argv.includes('--draft');
const OUT = join(HERE, 'out', slug);
rmSync(join(OUT, 'frames'), { recursive: true, force: true });
mkdirSync(join(OUT, 'frames'), { recursive: true });

console.log('1/4 voice');
const says = short.segments.map((s) => s.say);
const lines = DRAFT ? says.map(estimate)
  : process.argv.includes('--line-by-line') ? await inTurn(says, (t) => speak(t, VOICE))
  : await byPart(short.segments, (texts) => speakAll(texts, VOICE));
lines.forEach((line, i) => console.log(`  ${i + 1}. ${line.seconds.toFixed(1)}s  ${says[i]}`));

console.log('2/4 pictures');
for (const [name, { prompt, aspect }] of Object.entries(short.pictures ?? {})) {
  const file = join(OUT, `pic-${name}.png`);
  // A picture made by hand (in the Gemini app, say) and checked by eye wins
  // over the API: video/pictures/<slug>-<name>.png.
  const supplied = join(HERE, 'pictures', `${slug}-${name}.png`);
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
let clock = LEAD_IN;
const chapters = [];
for (const [i, seg] of short.segments.entries()) {
  if (seg.chapter) chapters.push({ at: chapters.length ? clock : 0, title: seg.chapter });
  const span = lines[i].seconds + (i === short.segments.length - 1 ? seg.hold ?? 1 : GAP);
  const shares = seg.frames.map((f) => f.share ?? 1);
  const whole = shares.reduce((a, b) => a + b, 0);
  // The first frame of the Short also covers the lead-in.
  let start = i === 0 ? 0 : clock;
  for (const [k, f] of seg.frames.entries()) {
    const duration = (span * shares[k]) / whole + (i === 0 && k === 0 ? LEAD_IN : 0);
    timeline.push({ ...f, start, duration });
    start += duration;
  }
  audio.push(lines[i].pcm, silence(span - lines[i].seconds));
  clock += span;
}
writeFileSync(join(OUT, 'voice.wav'), wav(Buffer.concat(audio), rate));

const renderer = await openRenderer(W, H, SCALE);
try {
  // Zuri's cut-outs, eye open and closed; ffmpeg moves her over the stills.
  for (const [name, blink] of [['zuri', false], ['zuri-blink', true]]) {
    const { html, clip } = spritePage(blink);
    writeFileSync(join(OUT, `${name}.html`), html);
    writeFileSync(join(OUT, `${name}.png`), await renderer.shoot(join(OUT, `${name}.html`), clip));
  }
  for (const [n, f] of timeline.entries()) {
    const name = String(n + 1).padStart(2, '0');
    const html = LAYOUTS[f.scene]({ subject: short.subject, ...f, picture: f.picture && `../pic-${f.picture}.png` });
    writeFileSync(join(OUT, 'frames', `${name}.html`), html);
    f.zuri = zuriSlot(html);
    writeFileSync(join(OUT, 'frames', `${name}.png`), await renderer.shoot(join(OUT, 'frames', `${name}.html`)));
    f.png = `frames/${name}.png`;
    console.log(`  ${name}.png  ${f.scene}  ${f.start.toFixed(2)}s +${f.duration.toFixed(2)}s`);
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

const ffmpeg = findFfmpeg();
if (!ffmpeg) {
  console.log('  ffmpeg not installed: open preview.html to watch; the MP4 is made once ffmpeg is in place.');
} else {
  // The concat demuxer reads each still for its duration; the last one is
  // listed twice or its duration is ignored.
  const list = timeline.map((f) => `file '${f.png}'\nduration ${f.duration.toFixed(3)}`).join('\n') + `\nfile '${timeline.at(-1).png}'\n`;
  writeFileSync(join(OUT, 'frames.txt'), list);
  writeFileSync(join(OUT, 'motion.txt'), motionGraph(timeline, { scale: SCALE, fps: FPS, width: W, height: H }));
  // YouTube takes thumbnails up to 2 MB; a 1280×720 JPEG is well inside it.
  if (WIDE && spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', 'thumbnail.png', '-vf', 'scale=1280:720:flags=lanczos', '-q:v', '3', 'thumbnail.jpg'], { cwd: OUT }).status !== 0) {
    throw new Error('ffmpeg could not make the thumbnail');
  }
  if (WIDE) encodeInSections(ffmpeg, timeline);
  else {
    const run = spawnSync(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'frames.txt', '-i', 'voice.wav',
      ...SPRITES, '-/filter_complex', 'motion.txt', '-map', '[vout]', '-map', '1:a',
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
 * voice so motionGraph's cut-outs stay inputs 2 and 3.
 */
function encodeInSections(ffmpeg, timeline) {
  const sections = Array.from({ length: Math.ceil(timeline.length / SECTION) }, (_, i) => timeline.slice(i * SECTION, (i + 1) * SECTION));
  const parts = sections.map((frames, i) => {
    const base = frames[0].start;
    const end = frames.at(-1).start + frames.at(-1).duration;
    const count = Math.round(end * FPS) - Math.round(base * FPS);
    const rebased = frames.map((f) => ({ ...f, start: f.start - base }));
    const [list, graph, part] = [`part-${i}.txt`, `part-${i}-motion.txt`, `part-${i}.mp4`];
    writeFileSync(join(OUT, list), rebased.map((f) => `file '${f.png}'\nduration ${f.duration.toFixed(3)}`).join('\n') + `\nfile '${frames.at(-1).png}'\n`);
    writeFileSync(join(OUT, graph), motionGraph(rebased, { scale: SCALE, fps: FPS, width: W, height: H }));
    const run = spawnSync(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list,
      '-f', 'lavfi', '-i', 'anullsrc', ...SPRITES, '-/filter_complex', graph, '-map', '[vout]',
      ...X264, '-frames:v', String(count), part,
    ], { cwd: OUT, stdio: 'inherit' });
    if (run.status !== 0) throw new Error(`ffmpeg failed on section ${i + 1} of ${sections.length}`);
    console.log(`  section ${i + 1}/${sections.length}  ${count} frames`);
    return part;
  });
  writeFileSync(join(OUT, 'parts.txt'), parts.map((p) => `file '${p}'`).join('\n') + '\n');
  const joined = spawnSync(ffmpeg, [
    '-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'parts.txt', '-i', 'voice.wav',
    '-map', '0:v', '-map', '1:a', '-c:v', 'copy', ...AAC, '-shortest', '-movflags', '+faststart', `${slug}.mp4`,
  ], { cwd: OUT, stdio: 'inherit' });
  if (joined.status !== 0) throw new Error('ffmpeg could not join the sections');
  parts.forEach((p, i) => [p, `part-${i}.txt`, `part-${i}-motion.txt`].forEach((f) => rmSync(join(OUT, f))));
  rmSync(join(OUT, 'parts.txt'));
}

/** Draft timing: about 15 characters a second, Zuri's pace in the voice tests. */
function estimate(text) {
  const rate = 24000, seconds = Math.max(1, text.length / 15);
  return { pcm: Buffer.alloc(Math.round(seconds * rate) * 2), rate, seconds };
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
<body><h1>${short.title}</h1><img id="f" src="${frames[0].png}"><audio id="a" src="voice.wav" controls></audio>
<p>Press play. Approval preview only: the frames and voice of the finished Short.</p>
<script>const F=${JSON.stringify(frames.map(({ png, start }) => ({ png, start })))},img=document.getElementById('f'),a=document.getElementById('a');
F.forEach(f=>{new Image().src=f.png});
(function tick(){const t=a.currentTime;let cur=F[0];for(const f of F)if(f.start<=t)cur=f;if(!img.src.endsWith(cur.png))img.src=cur.png;requestAnimationFrame(tick)})();</script>
</body></html>`;
}
