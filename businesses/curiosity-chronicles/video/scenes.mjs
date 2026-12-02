/**
 * The scene layouts a Short is built from, 1080×1920, in the brand system.
 *
 * Shorts cover the bottom ~320px and the right edge with buttons and the
 * title, so everything that teaches sits between 120px and 1560px.
 * Words with class "cap" pop in when they change (lib/captions.mjs).
 */
import { ASSETS, C, SUBJECTS, doodles, page, zuri } from '../brand/build.mjs';
import { groupRow } from './items.mjs';

export { hen } from './items.mjs';

const W = 1080, H = 1920;

const frame = (subject, inner) => {
  const s = SUBJECTS[subject];
  return page(W, H, `<div style="position:relative;width:${W}px;height:${H}px;overflow:hidden;background:${s.color}">
    ${doodles(W, H, s.glyphs, C.white, 26, [80, 160], .12)}
    <div class="baloo" style="position:absolute;top:120px;left:0;right:0;text-align:center">
      <span style="display:inline-block;background:${C.night};color:${C.white};font-weight:800;font-size:54px;
            padding:4px 40px 0;border-radius:60px;letter-spacing:.06em">${s.label}</span></div>
    ${inner}</div>`);
};

const heading = (text, top, size = 112, color = C.white) => `
  <div class="baloo cap" style="position:absolute;top:${top}px;left:70px;right:70px;text-align:center;color:${color};
       font-weight:800;font-size:${size}px;line-height:1.02;text-shadow:0 8px 0 rgba(29,43,83,.3)">${text}</div>`;

/**
 * Where Zuri sits. The still keeps only her branch; make.mjs reads the
 * data-zuri marker and moves her over the video, hopping and blinking.
 */
export const zuriAt = (left, top, width, flip = false) => `
  <div data-zuri="${left},${top},${width},${flip ? 1 : 0}" style="position:absolute;left:${left}px;top:${top}px;width:${width}px;${flip ? 'transform:scaleX(-1)' : ''}">${zuri({ figure: false })}</div>`;

export const disc = (left, top, size, inner) => `
  <div style="position:absolute;left:${left}px;top:${top}px;width:${size}px;height:${size}px;border-radius:50%;
       background:${C.cream};box-shadow:0 14px 0 rgba(29,43,83,.25),inset 0 0 0 16px ${C.savanna};
       display:grid;place-items:center">${inner}</div>`;

/** The lesson's groups: hens by default, so the first Short's script still renders. */
const lesson = (f) => ({ item: f.item ?? 'legs', container: f.container ?? 'hen', per: f.per ?? 2 });

export const SCENES = {
  /** Opening: the question on screen from the first frame, with the picture — or, without one, the groups. */
  hook: ({ subject, question, picture, ...f }) => frame(subject, `
    ${heading(question, 230)}
    ${picture ? `<div style="position:absolute;top:620px;left:110px;width:860px;height:860px;border-radius:56px;overflow:hidden;
         background:${C.cream};box-shadow:0 16px 0 rgba(29,43,83,.25),0 0 0 14px ${C.cream}">
      <img src="${picture}" style="width:100%;height:100%;object-fit:cover"></div>`
      : groupRow({ ...lesson(f), count: f.groups ?? 3, top: 700 })}
    ${zuriAt(-10, 1330, 340)}`),

  countdown: ({ subject, n }) => frame(subject, `
    ${heading('Think!', 260, 150)}
    ${disc(240, 560, 600, `<div class="baloo cap" style="font-weight:800;font-size:420px;line-height:1;color:${C.night};margin-top:40px">${n}</div>`)}
    ${zuriAt(60, 1230, 380)}`),

  count: ({ subject, title, hens, groups, lit, badges, total, ...f }) => frame(subject, `
    ${heading(title, 260)}
    ${groupRow({ ...lesson(f), count: groups ?? hens, lit, badges })}
    <div class="baloo cap" style="position:absolute;top:1130px;left:0;right:0;text-align:center;font-weight:800;font-size:150px;
         color:${C.night}">${total}</div>`),

  answer: ({ subject, line, equation, groups = 3, ...f }) => frame(subject, `
    ${heading(line, 260, 140)}
    <div style="position:absolute;top:520px;left:0;right:0;text-align:center">
      <span class="baloo" style="display:inline-block;background:${C.night};color:${C.savanna};font-weight:800;font-size:190px;
            line-height:1;padding:50px 70px 30px;border-radius:70px;box-shadow:0 14px 0 rgba(29,43,83,.25)">${equation}</span></div>
    ${groupRow({ ...lesson(f), count: groups, lit: groups, badges: Array(groups).fill(String(lesson(f).per)), top: 880 })}
    ${zuriAt(350, 1240, 380)}`),

  challenge: ({ subject, question, hens, groups, ...f }) => frame(subject, `
    ${heading('Your turn!', 250, 150, C.savanna)}
    ${heading(question, 450, 100)}
    ${groupRow({ ...lesson(f), count: groups ?? hens, top: 820 })}
    ${zuriAt(60, 1310, 320)}`),

  // ── English: phonics ──────────────────────────────────────────────────

  /** The letter, big and small, on a cream card. */
  letter: ({ subject, letter, caption, labels }) => frame(subject, `
    ${heading(caption, 250, 110)}
    ${card(110, 520, 860, 760, `
      <div style="display:flex;justify-content:center;align-items:flex-end;gap:70px">
        ${[letter.toUpperCase(), letter].map((ch, i) => `<div style="text-align:center">
          <div class="baloo" style="font-weight:800;font-size:${i ? 420 : 520}px;line-height:.9;color:${i ? C.english : C.night}">${ch}</div>
          ${labels ? `<div class="nunito" style="font-weight:800;font-size:56px;color:${C.night};margin-top:16px">${i ? 'little' : 'big'}</div>` : ''}
        </div>`).join('')}
      </div>`)}
    ${zuriAt(-10, 1330, 340)}`),

  /** The sound the letter makes, written the phonics-book way: /b/. */
  sound: ({ subject, letter, shown }) => frame(subject, `
    ${heading(`${letter.toUpperCase()} says…`, 260, 130)}
    ${disc(190, 520, 700, `<div class="baloo" style="font-weight:800;font-size:${shown.length > 3 ? 230 : 300}px;line-height:1;color:${C.night};margin-top:30px">${shown}</div>`)}
    ${zuriAt(60, 1260, 380)}`),

  /** One word: its picture, and the word with the letter picked out. */
  word: ({ subject, letter, word, emoji, ends }) => frame(subject, `
    ${card(140, 300, 800, 700, `<div style="${EMOJI}font-size:440px;line-height:1">${emoji}</div>`)}
    <div class="baloo cap" style="position:absolute;top:1060px;left:40px;right:40px;text-align:center;font-weight:800;
         font-size:${word.length > 8 ? 150 : 190}px;line-height:1;color:${C.white};text-shadow:0 8px 0 rgba(29,43,83,.3)">${mark(word, letter, ends)}</div>
    ${zuriAt(-10, 1330, 300)}`),

  /** All three words together, to say back. */
  review: ({ subject, letter, words, ends }) => frame(subject, `
    ${heading('Now you say it!', 250, 120)}
    ${words.map(({ word, emoji }, i) => card(110, 470 + i * 330, 860, 290, `
      <div style="display:flex;align-items:center;gap:50px;width:100%;padding:0 50px">
        <div style="${EMOJI}font-size:190px;line-height:1">${emoji}</div>
        <div class="baloo" style="font-weight:800;font-size:${word.length > 8 ? 90 : 120}px;color:${C.night}">${mark(word, letter, ends, C.english)}</div>
      </div>`)).join('')}`),

  /** The challenge: find something else with the sound. */
  find: ({ subject, shown, ends }) => frame(subject, `
    ${heading('Your turn!', 250, 150, C.savanna)}
    ${heading(ends ? 'What else ends with' : 'What starts with', 470, 100)}
    ${disc(240, 700, 600, `<div class="baloo" style="font-weight:800;font-size:${shown.length > 3 ? 190 : 250}px;line-height:1;color:${C.night};margin-top:30px">${shown}?</div>`)}
    ${zuriAt(60, 1310, 320)}`),

  // ── Science: explainers ───────────────────────────────────────────────

  /** The question, big, with its picture. */
  ask: ({ subject, question, emoji, picture }) => frame(subject, `
    ${heading(question, 240, question.length > 28 ? 100 : 118)}
    ${disc(190, 640, 700, art(picture, '50%', `<div style="${EMOJI}font-size:380px;line-height:1">${emoji}</div>`))}
    ${zuriAt(-10, 1330, 340)}`),

  /** One step of the answer: a picture and a few words, with how far along we are. */
  explain: ({ subject, emoji, caption, step, of, picture }) => frame(subject, `
    <div style="position:absolute;top:250px;left:0;right:0;display:flex;justify-content:center;gap:22px">
      ${Array.from({ length: of }, (_, i) => `<div style="width:46px;height:46px;border-radius:50%;
        background:${i < step ? C.savanna : 'rgba(255,255,255,.35)'};box-shadow:0 6px 0 rgba(29,43,83,.2)"></div>`).join('')}</div>
    ${card(110, 380, 860, 720, art(picture, '56px', `<div style="${EMOJI}font-size:${[400, 400, 300, 220][pictures(emoji)] ?? 220}px;line-height:1;white-space:nowrap">${emoji}</div>`))}
    ${heading(caption, 1160, caption.length > 18 ? 96 : 116)}
    ${zuriAt(-10, 1390, 280)}`),

  /** The surprising fact. */
  wow: ({ subject, emoji, caption, picture }) => frame(subject, `
    ${heading('Wow!', 230, 190, C.savanna)}
    ${disc(240, 480, 600, art(picture, '50%', `<div style="${EMOJI}font-size:330px;line-height:1">${emoji}</div>`))}
    ${heading(caption, 1130, caption.length > 18 ? 96 : 112)}
    ${zuriAt(720, 1420, 270, true)}`),

  /** The answer in one line. */
  recap: ({ subject, question, answer }) => frame(subject, `
    ${heading(question, 250, 90)}
    ${card(90, 560, 900, 640, `<div class="nunito" style="padding:0 60px;text-align:center;font-weight:800;
         font-size:${answer.length > 90 ? 64 : 76}px;line-height:1.22;color:${C.night}">${answer}</div>`)}
    ${heading('Now you know!', 1250, 110, C.savanna)}`),

  /** Sending the child off to explain it at home. */
  share: ({ subject, emoji }) => frame(subject, `
    ${heading('Your turn!', 250, 150, C.savanna)}
    ${heading('Tell someone at home!', 460, 100)}
    ${disc(240, 720, 600, `<div style="${EMOJI}font-size:300px;line-height:1">🏠</div>`)}
    <div style="position:absolute;left:760px;top:640px;${EMOJI}font-size:180px">${emoji}</div>
    ${zuriAt(60, 1310, 320)}`),

  end: () => ASSETS['end-card-1080x1920'][2],
};

/** How many pictures an emoji string draws: "🔵🏀" is two, "☀️" is one. */
export const pictures = (emoji) => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(emoji)].length;

/** Windows renders these in colour; the others are fallbacks. */
export const EMOJI = `font-family:'Segoe UI Emoji','Apple Color Emoji','Noto Color Emoji',sans-serif;`;

/** A hand-drawn picture when there is one, otherwise the emoji. */
export const art = (picture, radius, emoji) => (picture
  ? `<img src="${picture}" style="width:100%;height:100%;object-fit:cover;border-radius:${radius}">`
  : emoji);

export function card(left, top, width, height, inner) {
  return `<div style="position:absolute;left:${left}px;top:${top}px;width:${width}px;height:${height}px;border-radius:56px;
       background:${C.cream};box-shadow:0 16px 0 rgba(29,43,83,.25);display:flex;align-items:center;justify-content:center">${inner}</div>`;
}

/** The word with its first letter (or, for x, its last) in the brand yellow. */
function mark(word, letter, ends, color = C.savanna) {
  const at = ends ? word.lastIndexOf(letter) : 0;
  if (at < 0) return word;
  return `${word.slice(0, at)}<span style="color:${color}">${word[at]}</span>${word.slice(at + 1)}`;
}
