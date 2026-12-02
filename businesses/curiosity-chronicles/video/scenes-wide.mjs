/**
 * The scene layouts of a long video, 1920×1080 (16:9), in the brand system.
 *
 * The same scenes as a Short's explainer, laid out side by side: the picture
 * on the left, the words on the right, Zuri in a corner. Scene names match
 * scenes.mjs, so Zuri moves the same way (lib/motion.mjs).
 */
import { C, SUBJECTS, doodles, page, zuri } from '../brand/build.mjs';
import { EMOJI, art, card, disc, pictures, zuriAt } from './scenes.mjs';

const W = 1920, H = 1080;

const frame = (subject, inner) => {
  const s = SUBJECTS[subject];
  return page(W, H, `<div style="position:relative;width:${W}px;height:${H}px;overflow:hidden;background:${s.color}">
    ${doodles(W, H, s.glyphs, C.white, 30, [70, 140], .12)}
    <div class="baloo" style="position:absolute;top:50px;left:70px">
      <span style="display:inline-block;background:${C.night};color:${C.white};font-weight:800;font-size:40px;
            padding:2px 32px 0;border-radius:50px;letter-spacing:.06em">${s.label}</span></div>
    ${inner}</div>`);
};

/** Words in a box: { left, top, width }, centred in it. */
const text = (inner, { left, top, width, size = 96, color = C.white, align = 'center' }) => `
  <div class="baloo cap" style="position:absolute;left:${left}px;top:${top}px;width:${width}px;text-align:${align};color:${color};
       font-weight:800;font-size:${size}px;line-height:1.04;text-shadow:0 7px 0 rgba(29,43,83,.3)">${inner}</div>`;

const pill = (inner, left, top, width) => `
  <div style="position:absolute;left:${left}px;top:${top}px;width:${width}px;text-align:center">
    <span class="baloo" style="display:inline-block;background:${C.savanna};color:${C.night};font-weight:800;font-size:50px;
          padding:6px 36px 0;border-radius:50px;box-shadow:0 8px 0 rgba(29,43,83,.22)">${inner}</span></div>`;

const emojiRow = (emojis, top, size) => `
  <div style="position:absolute;top:${top}px;left:0;right:0;display:flex;justify-content:center;gap:40px">
    ${emojis.map((e) => `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${C.cream};display:grid;place-items:center;
      box-shadow:0 10px 0 rgba(29,43,83,.22),inset 0 0 0 10px ${C.savanna}"><div style="${EMOJI}font-size:${Math.round(size * 0.55)}px;line-height:1">${e}</div></div>`).join('')}
  </div>`;

const RIGHT = { left: 960, width: 880 };

export const SCENES_WIDE = {
  /** The episode's title, with a picture for each question. */
  title: ({ subject, heading, emojis }) => frame(subject, `
    ${text(heading, { left: 120, top: 170, width: 1680, size: 150, color: C.white })}
    ${emojiRow(emojis, 470, 260)}
    ${zuriAt(70, 790, 300)}`),

  /** One question: its picture, its number, and the question. */
  ask: ({ subject, question, emoji, number, of, picture }) => frame(subject, `
    ${disc(170, 210, 660, art(picture, '50%', `<div style="${EMOJI}font-size:360px;line-height:1">${emoji}</div>`))}
    ${number ? pill(`Question ${number} of ${of}`, RIGHT.left, 250, RIGHT.width) : ''}
    ${text(question, { ...RIGHT, top: 380, size: question.length > 30 ? 104 : 124 })}
    ${zuriAt(1560, 800, 290, true)}`),

  explain: ({ subject, emoji, caption, step, of, picture }) => frame(subject, `
    <div style="position:absolute;top:58px;left:0;right:0;display:flex;justify-content:center;gap:20px">
      ${Array.from({ length: of }, (_, i) => `<div style="width:40px;height:40px;border-radius:50%;
        background:${i < step ? C.savanna : 'rgba(255,255,255,.35)'};box-shadow:0 5px 0 rgba(29,43,83,.2)"></div>`).join('')}</div>
    ${card(130, 170, 780, 760, art(picture, '56px', `<div style="${EMOJI}font-size:${[380, 380, 290, 210][pictures(emoji)] ?? 210}px;line-height:1;white-space:nowrap">${emoji}</div>`))}
    ${text(caption, { ...RIGHT, top: 360, size: caption.length > 18 ? 110 : 130 })}
    ${zuriAt(1560, 800, 290, true)}`),

  wow: ({ subject, emoji, caption, picture }) => frame(subject, `
    ${disc(200, 220, 640, art(picture, '50%', `<div style="${EMOJI}font-size:${[340, 340, 220][pictures(emoji)] ?? 160}px;line-height:1;white-space:nowrap">${emoji}</div>`))}
    ${text('Wow!', { ...RIGHT, top: 180, size: 200, color: C.savanna })}
    ${text(caption, { ...RIGHT, top: 450, size: caption.length > 18 ? 104 : 120 })}
    ${zuriAt(1560, 800, 290, true)}`),

  recap: ({ subject, question, answer }) => frame(subject, `
    ${text(question, { left: 120, top: 120, width: 1680, size: 84 })}
    ${card(210, 280, 1500, 520, `<div class="nunito" style="padding:0 80px;text-align:center;font-weight:800;
         font-size:${answer.length > 90 ? 70 : 82}px;line-height:1.22;color:${C.night}">${answer}</div>`)}
    ${text('Now you know!', { left: 120, top: 860, width: 1680, size: 110, color: C.savanna })}`),

  share: ({ subject, emojis }) => frame(subject, `
    ${text('Your turn!', { left: 120, top: 120, width: 1680, size: 150, color: C.savanna })}
    ${text('Tell someone at home!', { left: 120, top: 300, width: 1680, size: 110 })}
    ${emojiRow(['🏠', ...emojis], 520, 220)}
    ${zuriAt(70, 800, 290)}`),

  end: () => page(W, H, `
    <div style="position:relative;width:${W}px;height:${H}px;overflow:hidden;background:linear-gradient(180deg,${C.savanna},${C.sunrise})">
      ${doodles(W, H, [...SUBJECTS.maths.glyphs, ...SUBJECTS.english.glyphs], C.night, 30, [60, 130], .1)}
      <div style="position:absolute;top:150px;left:180px;width:640px;height:640px;border-radius:50%;background:${C.cream};
           box-shadow:0 14px 0 rgba(29,43,83,.2);display:grid;place-items:center"><div style="width:520px;margin-top:-20px">${zuri()}</div></div>
      ${text('Learn something new tomorrow!', { left: 900, top: 230, width: 900, size: 120, color: C.night })}
      <div style="position:absolute;left:900px;width:900px;top:640px;text-align:center">
        <span class="nunito" style="display:inline-block;background:${C.night};border-radius:60px;padding:14px 44px;font-weight:800;font-size:50px">
          <span style="color:${C.maths}">Maths</span><span style="color:${C.cream}"> · </span><span style="color:${C.english}">English</span><span style="color:${C.cream}"> · </span><span style="color:${C.science}">Science</span>
        </span></div>
      <div class="baloo" style="position:absolute;left:900px;width:900px;top:800px;text-align:center;font-weight:800;font-size:64px;color:${C.night}">
        Curiosity <span style="color:${C.cream}">Chronicles</span></div>
    </div>`),

  /** The thumbnail: the heading huge, the pictures, Zuri big. Not a frame of the video. */
  thumbnail: ({ subject, heading, emojis }) => frame(subject, `
    ${text(heading, { left: 80, top: 130, width: 1100, size: 170, align: 'left' })}
    <div style="position:absolute;left:80px;top:700px;display:flex;gap:30px">
      ${emojis.map((e) => `<div style="width:220px;height:220px;border-radius:50%;background:${C.cream};display:grid;place-items:center;
        box-shadow:0 10px 0 rgba(29,43,83,.25),inset 0 0 0 10px ${C.savanna}"><div style="${EMOJI}font-size:130px;line-height:1">${e}</div></div>`).join('')}</div>
    <div style="position:absolute;left:1200px;top:260px;width:700px;height:700px;border-radius:50%;background:${C.cream};
         box-shadow:0 14px 0 rgba(29,43,83,.25),inset 0 0 0 18px ${C.savanna};display:grid;place-items:center">
      <div style="width:560px;margin-top:-20px">${zuri()}</div></div>`),
};
