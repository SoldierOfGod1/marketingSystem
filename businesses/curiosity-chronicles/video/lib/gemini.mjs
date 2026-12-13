/**
 * Zuri's voice and the explainer pictures, both from the Gemini API.
 *
 * Every result is cached by a hash of what was asked for, so re-running a
 * Short after a wording change only pays for the lines that changed, and the
 * free tier's per-minute limit is met with a wait rather than a failure.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT_ENV = join(HERE, '..', '..', '..', '..', '.env');
const CACHE = join(HERE, '..', 'cache');
const API = 'https://generativelanguage.googleapis.com/v1beta';

export const TTS_MODEL = 'gemini-3.8-flash-tts';
export const IMAGE_MODEL = 'gemini-3.1-flash-image';

function apiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  const line = existsSync(ROOT_ENV) && readFileSync(ROOT_ENV, 'utf8').match(/^GEMINI_API_KEY=(.*)$/m);
  if (!line) throw new Error('GEMINI_API_KEY is not set in .env');
  return line[1].trim().replace(/^"|"$/g, '');
}

const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));

async function generate(model, body, attempts = 5) {
  for (let i = 1; ; i++) {
    const res = await fetch(`${API}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey(), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (res.ok) return json;
    // A daily cap will not lift by waiting a minute; say so and stop.
    const daily = json.error?.details?.some((d) => d.violations?.some((v) => /PerDay/i.test(v.quotaId ?? '')));
    if (res.status === 429 && daily) {
      throw new Error(`${model}: today's free-tier quota is used up. It resets in about a day, or turn on billing for the Gemini project.`);
    }
    if (res.status !== 429 || i >= attempts) {
      throw new Error(`${model} failed (HTTP ${res.status}): ${json.error?.message?.slice(0, 200) ?? 'no detail'}`);
    }
    const retry = json.error?.details?.find((d) => d.retryDelay)?.retryDelay;
    const seconds = Math.min(90, Math.ceil(parseFloat(retry ?? '30')) + 2);
    console.log(`  free-tier limit reached; waiting ${seconds}s`);
    await wait(seconds);
  }
}

function cached(kind, key, ext, make) {
  const file = join(CACHE, kind, `${createHash('sha1').update(key).digest('hex').slice(0, 16)}.${ext}`);
  if (existsSync(file)) return Promise.resolve(readFileSync(file));
  return make().then((buf) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, buf);
    return buf;
  });
}

const firstInline = (json) => json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;

/** Raw 16-bit mono PCM, whether the API sent a WAV or bare samples. */
function toPcm(buf, mime) {
  if (buf.subarray(0, 4).toString() !== 'RIFF') {
    return { pcm: buf, rate: Number(/rate=(\d+)/.exec(mime ?? '')?.[1] ?? 24000) };
  }
  const rate = buf.readUInt32LE(24);
  for (let at = 12; at < buf.length - 8; ) {
    const id = buf.toString('ascii', at, at + 4), size = buf.readUInt32LE(at + 4);
    if (id === 'data') return { pcm: buf.subarray(at + 8, at + 8 + size), rate };
    at += 8 + size + (size % 2);
  }
  throw new Error('voice audio has no data chunk');
}

/**
 * The longest a reading of `text` can honestly take. In December the voice
 * model began returning ~20 s for a four-word line (it seems to read the style
 * aloud too); a check here stops that audio reaching a video.
 */
export function longestReading(text) {
  const words = text.split(/\s+/).filter(Boolean).length;
  return 3 + words;
}

function checkedLength(text, pcm, rate) {
  const seconds = pcm.length / 2 / rate;
  const limit = longestReading(text);
  if (seconds > limit) {
    throw new Error(`the voice came back ${seconds.toFixed(1)}s for ${limit - 3} words (at most ${limit}s): it read more than the line ("${text.slice(0, 40)}…")`);
  }
  return seconds;
}

/** One spoken line in Zuri's voice: { pcm, rate, seconds }. */
export async function speak(text, { voice, style }) {
  const key = JSON.stringify([TTS_MODEL, voice, style, text]);
  const audio = await cached('voice', key, 'wav', async () => {
    const json = await generate(TTS_MODEL, {
      contents: [{ parts: [{ text: style ? `${style}\n${text}` : text }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice } } },
    });
    const part = firstInline(json);
    if (!part) throw new Error(`no audio returned for: ${text}`);
    const { pcm, rate } = toPcm(Buffer.from(part.data, 'base64'), part.mimeType);
    checkedLength(text, pcm, rate); // before caching, so a bad reading is not kept
    return wav(pcm, rate);
  });
  const { pcm, rate } = toPcm(audio);
  return { pcm, rate, seconds: checkedLength(text, pcm, rate) };
}

/**
 * Every line of a Short from one request: the free tier allows ten a day, so
 * a request per line would cap the channel at one Short a day. Zuri reads the
 * lines with a long pause between them, and the audio is cut at the longest
 * silences. Returns one { pcm, rate, seconds } per line.
 */
export async function speakAll(texts, voiceSettings) {
  const whole = await speak(texts.join(' <long pause> '), voiceSettings);
  const parts = splitAtPauses(whole.pcm, whole.rate, texts);

  // A cut in the wrong place shows up as a line far too long or short for
  // its words; better to stop than to put the wrong words on screen.
  const perChar = whole.seconds / texts.join('').length;
  parts.forEach((p, i) => {
    const ratio = p.seconds / (texts[i].length * perChar);
    if (ratio < 0.4 || ratio > 2.5) {
      throw new Error(`could not split the voice cleanly at line ${i + 1} ("${texts[i].slice(0, 40)}…"); run again with --line-by-line`);
    }
  });
  return parts;
}

/** How long a line should take, in units of one character; a "..." is a held beat. */
const weight = (text) => text.length + (text.match(/\.\.\.|…/g) ?? []).length * 8;

/**
 * Cuts the voice at the pauses that make each line's length best fit its
 * words. Zuri's "two... four... six" pauses are as long as the pauses between
 * lines, so the longest pauses alone put cuts mid-line, and the screen would
 * show the answer while she is still counting.
 */
export function splitAtPauses(pcm, rate, texts) {
  const count = texts.length;
  const step = Math.round(rate * 0.01), n = Math.floor(pcm.length / 2 / step);
  const level = Array.from({ length: n }, (_, w) => {
    let sum = 0;
    for (let i = 0; i < step; i++) { const s = pcm.readInt16LE((w * step + i) * 2); sum += s * s; }
    return Math.sqrt(sum / step);
  });
  const quiet = Math.max(...level) * 0.03;

  const runs = [];
  for (let w = 0, start = -1; w <= n; w++) {
    const silent = w < n && level[w] < quiet;
    if (silent && start < 0) start = w;
    if (!silent && start >= 0) { if (start > 0 && w < n) runs.push({ start, end: w }); start = -1; }
  }
  const cuts = bestCuts(runs.filter((r) => r.end - r.start >= 20), texts, level, quiet, n);
  if (cuts.length !== count - 1) throw new Error('not enough pauses in the voice to split it into lines');

  const edges = [0, ...cuts, n];
  return edges.slice(0, -1).map((from, i) => {
    let a = from, b = edges[i + 1];
    while (a < b && level[a] < quiet) a++;
    while (b > a && level[b - 1] < quiet) b--;
    const pad = 5; // 50 ms either side keeps the breath in
    const slice = pcm.subarray(Math.max(0, a - pad) * step * 2, Math.min(n, b + pad) * step * 2);
    return { pcm: slice, rate, seconds: slice.length / 2 / rate };
  });
}

/**
 * Picks count-1 pauses, in order, minimising how far each line's spoken
 * length strays from its share of the words (a small bonus for longer pauses
 * breaks ties). `runs` are pauses in 10 ms windows; returns window indexes.
 */
function bestCuts(runs, texts, level, quiet, n) {
  const k = texts.length - 1;
  if (runs.length < k) return [];
  let first = 0, last = n;
  while (first < n && level[first] < quiet) first++;
  while (last > first && level[last - 1] < quiet) last--;
  const weights = texts.map(weight), total = weights.reduce((a, b) => a + b, 0);
  const speech = last - first - runs.reduce((s, r) => s + r.end - r.start, 0) * (k / runs.length);
  const expected = weights.map((w) => (w / total) * speech);
  const miss = (i, from, to) => ((to - from - expected[i]) / expected[i]) ** 2;

  // best[j][r]: lowest cost with line j ending at run r.
  const best = Array.from({ length: k }, () => new Array(runs.length).fill(Infinity));
  const back = Array.from({ length: k }, () => new Array(runs.length).fill(-1));
  const bonus = (r) => (runs[r].end - runs[r].start) / 100;
  for (let r = 0; r < runs.length; r++) best[0][r] = miss(0, first, runs[r].start) - bonus(r);
  for (let j = 1; j < k; j++) {
    for (let r = j; r < runs.length; r++) {
      for (let p = j - 1; p < r; p++) {
        const c = best[j - 1][p] + miss(j, runs[p].end, runs[r].start) - bonus(r);
        if (c < best[j][r]) { best[j][r] = c; back[j][r] = p; }
      }
    }
  }
  let end = -1, lowest = Infinity;
  for (let r = k - 1; r < runs.length; r++) {
    const c = best[k - 1][r] + miss(k, runs[r].end, last);
    if (c < lowest) { lowest = c; end = r; }
  }
  const picked = [];
  for (let j = k - 1, r = end; j >= 0; r = back[j][r], j--) picked.unshift(runs[r]);
  return picked.map((r) => Math.round((r.start + r.end) / 2));
}

/** One explainer picture, PNG or JPEG bytes. */
export async function picture(prompt, aspectRatio = '1:1') {
  return cached('pictures', JSON.stringify([IMAGE_MODEL, aspectRatio, prompt]), 'png', async () => {
    const json = await generate(IMAGE_MODEL, {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio } },
    });
    const part = firstInline(json);
    if (!part) throw new Error(`no picture returned: ${JSON.stringify(json).slice(0, 200)}`);
    return Buffer.from(part.data, 'base64');
  });
}

export function wav(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
