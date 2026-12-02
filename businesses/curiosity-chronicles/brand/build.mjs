/**
 * Curiosity Chronicles brand kit: every logo, profile picture, banner and
 * video card, drawn as code and rendered to exact-size PNGs with Chrome.
 *
 *     node brand/build.mjs            render everything into brand/out/
 *     node brand/build.mjs avatar     render only names containing "avatar"
 *
 * Change a colour or a line here and run it again; nothing is hand-edited.
 */
import { writeFileSync, mkdirSync, existsSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
const SRC = join(HERE, 'src');

/* ---------- the system ---------- */

export const C = {
  night: '#1D2B53',     // outlines, headings
  sunrise: '#FF8C1A',   // the brand colour: Zuri's body
  savanna: '#FFC93C',   // highlights, stars
  cream: '#FFF6E5',     // backgrounds
  maths: '#12A4B5',     // teal  — numbers
  english: '#FF5D73',   // coral — words
  science: '#3DBE6B',   // green — discovery
  white: '#FFFFFF',
};

export const SUBJECTS = {
  maths: { color: C.maths, label: 'MATHS', glyphs: ['+', '×', '÷', '=', '7', '3', '%', '½'] },
  english: { color: C.english, label: 'ENGLISH', glyphs: ['A', 'b', 'c', '?', '!', 'Zz', 'Ee', '“ ”'] },
  science: { color: C.science, label: 'SCIENCE', glyphs: ['☀', '⚛', '🌱', '💧', '🔬', '★', '☁', '⚡'] },
};

const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@600;700;800&family=Nunito:wght@600;700;800&display=block" rel="stylesheet">`;

/**
 * Zuri, the chameleon. Faces right, holds a branch, tail curled.
 * Three stripes across the body carry the subject colours.
 *
 * The video draws the branch and Zuri apart so she can hop off it:
 * `figure: false` is the branch alone, `branch: false` is Zuri alone,
 * `blink` closes her eye, and `talk` opens her mouth mid-word.
 */
export function zuri({ body = C.sunrise, outline = C.night, stripes = true, branch = true, figure = true, blink = false, talk = false } = {}) {
  const BODY = 'M44 118 C42 82 78 58 120 60 C152 62 176 82 178 108 C180 130 164 142 142 142 L76 142 C56 142 45 134 44 118 Z';
  return `<svg viewBox="0 0 220 200" xmlns="http://www.w3.org/2000/svg">
  <defs><clipPath id="zb"><path d="${BODY}"/></clipPath></defs>
  ${branch ? `<!-- branch -->
  <path d="M18 166 C70 160 150 160 206 168" fill="none" stroke="${outline}" stroke-width="9" stroke-linecap="round"/>` : ''}
  ${figure ? `<!-- tail -->
  <path d="M50 132 C22 138 14 176 44 180 C66 183 72 156 54 152 C42 150 40 166 52 166"
        fill="none" stroke="${outline}" stroke-width="13" stroke-linecap="round"/>
  <path d="M50 132 C22 138 14 176 44 180 C66 183 72 156 54 152 C42 150 40 166 52 166"
        fill="none" stroke="${body}" stroke-width="6" stroke-linecap="round"/>
  <!-- legs -->
  <rect x="74" y="128" width="20" height="36" rx="10" fill="${body}" stroke="${outline}" stroke-width="6"/>
  <rect x="128" y="128" width="20" height="36" rx="10" fill="${body}" stroke="${outline}" stroke-width="6"/>
  <!-- body -->
  <path d="${BODY}" fill="${body}"/>
  ${stripes ? `<g clip-path="url(#zb)">
    <path d="M70 50 L92 50 L78 150 L56 150 Z" fill="${C.maths}"/>
    <path d="M98 50 L120 50 L106 150 L84 150 Z" fill="${C.english}"/>
    <path d="M126 50 L148 50 L134 150 L112 150 Z" fill="${C.science}"/>
  </g>` : ''}
  <path d="${BODY}" fill="none" stroke="${outline}" stroke-width="6" stroke-linejoin="round"/>
  <!-- casque: the helmet crest on a chameleon's head, pointing back -->
  <path d="M126 72 C124 54 140 40 156 52 C166 60 172 70 174 84 Z" fill="${body}" stroke="${outline}" stroke-width="6" stroke-linejoin="round"/>  <!-- eye: the turret, then the pupil looking up and forward -->
  <circle cx="150" cy="96" r="22" fill="${body}" stroke="${outline}" stroke-width="6"/>
  ${blink ? `<path d="M138 97 C144 104 156 104 162 97" fill="none" stroke="${outline}" stroke-width="5" stroke-linecap="round"/>`
    : `<circle cx="150" cy="96" r="14" fill="${C.white}" stroke="${outline}" stroke-width="4"/>
  <circle cx="155" cy="91" r="7" fill="${outline}"/>
  <circle cx="158" cy="88" r="2.4" fill="${C.white}"/>`}
  <!-- smile and cheek; talking opens the smile into a mouth with a tongue -->
  ${talk ? `<path d="M156 117 C163 121 171 119 176 113 C178 124 171 134 161 133 C154 132 153 122 156 117 Z"
        fill="${outline}"/>
  <path d="M160 129 C164 131 169 129 172 125 C171 131 165 133 160 129 Z" fill="${C.english}"/>`
    : `<path d="M158 124 C166 128 172 124 175 118" fill="none" stroke="${outline}" stroke-width="5" stroke-linecap="round"/>`}
  <circle cx="140" cy="122" r="5" fill="${C.english}" opacity=".55"/>` : ''}
</svg>`;
}

export const page = (w, h, body, css = '') => `<!doctype html><html><head><meta charset="utf-8">${FONTS}
<style>
  html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden;background:transparent}
  *{box-sizing:border-box}
  .baloo{font-family:'Baloo 2',system-ui,sans-serif}
  .nunito{font-family:'Nunito',system-ui,sans-serif}
  ${css}
</style></head><body>${body}</body></html>`;

/** Scattered subject glyphs, faint, for backgrounds. Deterministic. */
export function doodles(w, h, glyphs, color, count = 28, size = [60, 140], opacity = 0.16) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  return Array.from({ length: count }, (_, i) => {
    const g = glyphs[i % glyphs.length];
    const s = size[0] + rnd() * (size[1] - size[0]);
    return `<span class="baloo" style="position:absolute;left:${(rnd() * w).toFixed(0)}px;top:${(rnd() * h).toFixed(0)}px;
      font-size:${s.toFixed(0)}px;font-weight:800;color:${color};opacity:${opacity};transform:rotate(${(rnd() * 40 - 20).toFixed(0)}deg)">${g}</span>`;
  }).join('');
}

const wordmark = (size, tagline = '') => `
  <div class="baloo" style="line-height:.86;font-weight:800;font-size:${size}px;color:${C.night};letter-spacing:-.01em">
    Curiosity<br><span style="color:${C.sunrise}">Chronicles</span>
  </div>${tagline ? `<div class="nunito" style="margin-top:${size * 0.22}px;font-size:${size * 0.27}px;font-weight:800;color:${C.night};opacity:.8">${tagline}</div>` : ''}`;

export const TAGLINE = 'Big questions. Bright minds.';

/* ---------- the assets ---------- */

export const ASSETS = {
  // Profile picture for YouTube, TikTok and Instagram. They all crop to a circle,
  // so Zuri sits well inside it.
  'avatar-800': [800, 800, page(800, 800, `
    <div style="width:800px;height:800px;border-radius:50%;background:${C.cream};display:grid;place-items:center;
         box-shadow:inset 0 0 0 26px ${C.savanna}">
      <div style="width:660px;margin-top:-30px">${zuri()}</div>
    </div>`)],

  // Logo, side by side, on transparent. For video descriptions, documents, slides.
  'logo-horizontal': [1800, 560, page(1800, 560, `
    <div style="display:flex;align-items:center;gap:40px;padding:40px 60px;height:100%">
      <div style="width:520px;flex:none">${zuri()}</div>${wordmark(190)}
    </div>`)],

  'logo-stacked': [1100, 1100, page(1100, 1100, `
    <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;gap:10px;text-align:center">
      <div style="width:640px">${zuri()}</div>${wordmark(150)}
    </div>`)],

  // YouTube's channel watermark: 150×150, shown in the corner of every video.
  'youtube-watermark-150': [150, 150, page(150, 150, `
    <div style="width:150px;height:150px;border-radius:50%;background:${C.cream};display:grid;place-items:center;
         box-shadow:inset 0 0 0 7px ${C.savanna}"><div style="width:112px">${zuri()}</div></div>`)],

  // YouTube banner. Only the centre 1546×423 shows on every device; everything
  // that matters lives inside it, the rest is backdrop.
  'youtube-banner-2560x1440': [2560, 1440, page(2560, 1440, `
    <div style="position:relative;width:2560px;height:1440px;overflow:hidden;
         background:linear-gradient(180deg,${C.savanna} 0%,${C.sunrise} 100%)">
      ${doodles(1280, 1440, SUBJECTS.maths.glyphs, C.night, 22, [70, 150], .12)}
      <div style="position:absolute;left:1280px;top:0;width:1280px;height:1440px">
        ${doodles(1280, 1440, SUBJECTS.english.glyphs, C.night, 22, [70, 150], .12)}</div>
      <div style="position:absolute;left:507px;top:508px;width:1546px;height:423px;background:${C.cream};border-radius:60px;
           display:flex;align-items:center;gap:44px;padding:0 70px;box-shadow:0 18px 0 rgba(29,43,83,.18)">
        <div style="width:380px;flex:none">${zuri()}</div>
        <div>
          ${wordmark(112)}
          <div class="nunito" style="margin-top:22px;font-size:40px;font-weight:800;color:${C.night}">
            A new lesson every day:
            <span style="color:${C.maths}">Maths</span> ·
            <span style="color:${C.english}">English</span> ·
            <span style="color:${C.science}">Science</span>
          </div>
        </div>
      </div>
    </div>`)],
};

// One cover per subject for Shorts, TikTok and Reels (9:16), with an example
// question. The example is replaced per video; the layout stays.
const EXAMPLES = {
  maths: 'What is 7 × 8?',
  english: 'Which word rhymes with “sun”?',
  science: 'Why is the sky blue?',
};
for (const [key, s] of Object.entries(SUBJECTS)) {
  ASSETS[`cover-${key}-1080x1920`] = [1080, 1920, page(1080, 1920, `
    <div style="position:relative;width:1080px;height:1920px;overflow:hidden;background:${s.color}">
      ${doodles(1080, 1920, s.glyphs, C.white, 30, [80, 170], .14)}
      <div class="baloo" style="position:absolute;top:150px;left:0;right:0;text-align:center">
        <span style="display:inline-block;background:${C.night};color:${C.white};font-weight:800;font-size:64px;
              padding:6px 46px 0;border-radius:60px;letter-spacing:.06em">${s.label}</span>
      </div>
      <div class="baloo" style="position:absolute;top:380px;left:80px;right:80px;text-align:center;color:${C.white};
           font-weight:800;font-size:132px;line-height:1.02;text-shadow:0 8px 0 rgba(29,43,83,.35)">${EXAMPLES[key]}</div>
      <!-- Zuri stands on a cream disc: on a teal or green cover, the matching
           stripe would otherwise vanish into the background. -->
      <div style="position:absolute;top:880px;left:50%;transform:translateX(-50%);width:760px;height:760px;border-radius:50%;
           background:${C.cream};box-shadow:0 14px 0 rgba(29,43,83,.25),inset 0 0 0 18px ${C.savanna};display:grid;place-items:center">
        <div style="width:600px;margin-top:-20px">${zuri()}</div></div>
      <div class="baloo" style="position:absolute;bottom:120px;left:0;right:0;text-align:center;font-weight:800;
           font-size:62px;color:${C.night}">Curiosity <span style="color:${C.white}">Chronicles</span></div>
    </div>`)];
}

// The last two seconds of every video.
ASSETS['end-card-1080x1920'] = [1080, 1920, page(1080, 1920, `
  <div style="position:relative;width:1080px;height:1920px;overflow:hidden;
       background:linear-gradient(180deg,${C.savanna},${C.sunrise})">
    ${doodles(1080, 1920, [...SUBJECTS.maths.glyphs, ...SUBJECTS.english.glyphs], C.night, 30, [70, 150], .1)}
    <div style="position:absolute;top:200px;left:50%;transform:translateX(-50%);width:720px;height:720px;border-radius:50%;
         background:${C.cream};box-shadow:0 14px 0 rgba(29,43,83,.2);display:grid;place-items:center">
      <div style="width:580px;margin-top:-20px">${zuri()}</div></div>
    <div class="baloo" style="position:absolute;top:1010px;left:70px;right:70px;text-align:center;font-weight:800;
         font-size:118px;line-height:1;color:${C.night}">Learn something new tomorrow!</div>
    <div class="nunito" style="position:absolute;top:1330px;left:0;right:0;text-align:center;font-weight:800;font-size:52px;color:${C.night}">
      A new lesson every day:</div>
    <div style="position:absolute;top:1420px;left:0;right:0;text-align:center">
      <span class="nunito" style="display:inline-block;background:${C.night};border-radius:60px;padding:14px 44px;font-weight:800;font-size:52px">
        <span style="color:${C.maths}">Maths</span><span style="color:${C.cream}"> · </span><span style="color:${C.english}">English</span><span style="color:${C.cream}"> · </span><span style="color:${C.science}">Science</span>
      </span></div>
    <div class="baloo" style="position:absolute;bottom:140px;left:0;right:0;text-align:center;font-weight:800;font-size:64px;color:${C.night}">
      Curiosity <span style="color:${C.cream}">Chronicles</span></div>
  </div>`)];

/* ---------- render ---------- */

// Imported by the video maker for Zuri and the cards; render only when run.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();

function main() {
  const CHROME = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
  ].find((p) => existsSync(p));
  if (!CHROME) throw new Error('Chrome or Edge is needed to render the PNGs.');

  const only = process.argv[2];
  mkdirSync(OUT, { recursive: true });
  mkdirSync(SRC, { recursive: true });
  // A profile of its own: sharing the everyday Chrome profile makes headless
  // Chrome wait on the open browser and never return.
  const PROFILE = mkdtempSync(join(tmpdir(), 'cc-brand-'));
  process.on('exit', () => rmSync(PROFILE, { recursive: true, force: true }));

  // The mark as a standalone vector, for printing and for anyone editing it.
  writeFileSync(join(OUT, 'zuri-mark.svg'), zuri());
  writeFileSync(join(OUT, 'zuri-mark-one-colour.svg'), zuri({ body: C.white, stripes: false }));

  for (const [name, [w, h, html]] of Object.entries(ASSETS)) {
    if (only && !name.includes(only)) continue;
    const src = join(SRC, `${name}.html`);
    writeFileSync(src, html);
    const png = join(OUT, `${name}.png`);
    if (existsSync(png)) rmSync(png);
    execFileSync(CHROME, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check',
      `--window-size=${w},${h}`, '--default-background-color=00000000',
      '--virtual-time-budget=15000', `--screenshot=${png}`, pathToFileURL(src).href,
    ], { stdio: 'ignore' });
    console.log(`${existsSync(png) ? 'ok  ' : 'FAIL'} ${name}.png  ${w}×${h}`);
  }
}
