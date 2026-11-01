/**
 * Things a lesson counts, drawn in code: an image model can give a plate four
 * apples when the lesson says three, and on a counting lesson that is a wrong
 * answer. Each item is one 100×100 SVG; a group is a container holding `per`
 * of them, or, for hens, the hen itself (whose two legs are what is counted).
 */
import { C } from '../brand/build.mjs';

const o = C.night;
const svg = (inner) => `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"><g stroke="${o}" stroke-width="5"
  stroke-linecap="round" stroke-linejoin="round">${inner}</g></svg>`;

export const ITEMS = {
  apple: svg(`<path d="M50 30 C30 18 12 34 16 58 C20 82 38 92 50 86 C62 92 80 82 84 58 C88 34 70 18 50 30 Z" fill="${C.english}"/>
    <path d="M50 30 L52 14" fill="none"/><path d="M54 18 C64 8 76 12 76 12 C72 24 60 24 54 18 Z" fill="${C.science}"/>`),
  orange: svg(`<circle cx="50" cy="54" r="34" fill="${C.sunrise}"/><path d="M50 20 C58 10 70 12 70 12 C66 22 56 24 50 20 Z" fill="${C.science}"/>
    <circle cx="40" cy="48" r="2" fill="${o}" stroke="none"/><circle cx="58" cy="62" r="2" fill="${o}" stroke="none"/>`),
  egg: svg(`<path d="M50 12 C28 12 16 48 18 64 C20 84 36 92 50 92 C64 92 80 84 82 64 C84 48 72 12 50 12 Z" fill="${C.cream}"/>`),
  star: svg(`<path d="M50 8 L61 36 L91 38 L68 57 L76 88 L50 71 L24 88 L32 57 L9 38 L39 36 Z" fill="${C.savanna}"/>`),
  sweet: svg(`<path d="M28 50 L8 34 L10 66 Z" fill="${C.english}"/><path d="M72 50 L92 34 L90 66 Z" fill="${C.english}"/>
    <circle cx="50" cy="50" r="24" fill="${C.english}"/><path d="M38 40 C44 36 54 36 60 42" fill="none" stroke="${C.white}"/>`),
  ball: svg(`<circle cx="50" cy="50" r="38" fill="${C.white}"/><path d="M14 40 C38 52 62 52 86 40 M14 60 C38 72 62 72 86 60" fill="none" stroke="${C.maths}" stroke-width="8"/>
    <circle cx="50" cy="50" r="38" fill="none"/>`),
};

/** A hen drawn in code, so the number of legs is never left to an image model. */
export function hen({ lit = false, badge = '' } = {}) {
  // Legs are outlined in navy so they read on every subject colour, and lit
  // legs turn yellow: never the background's own colour.
  const o = C.night, leg = lit ? C.savanna : C.sunrise, width = lit ? 13 : 10;
  const legs = 'M92 196 L88 238 M88 238 L72 248 M88 238 L104 248 M128 196 L132 238 M132 238 L116 248 M132 238 L148 248';
  return `<svg viewBox="0 0 220 262" xmlns="http://www.w3.org/2000/svg">
    ${badge ? `<circle cx="110" cy="34" r="32" fill="${o}"/><text x="110" y="51" text-anchor="middle"
      style="font-family:'Baloo 2',sans-serif;font-weight:800;font-size:46px" fill="${C.white}">${badge}</text>` : ''}
    ${lit ? `<ellipse cx="110" cy="226" rx="62" ry="34" fill="${C.cream}" opacity=".55"/>` : ''}
    <g fill="none" stroke-linecap="round" stroke-linejoin="round">
      <path d="${legs}" stroke="${o}" stroke-width="${width + 8}"/>
      <path d="${legs}" stroke="${leg}" stroke-width="${width}"/>
    </g>
    <g stroke="${o}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">
      <path d="M40 120 C20 96 22 70 36 64 C44 84 52 92 62 100 Z" fill="${C.savanna}"/>
      <ellipse cx="110" cy="150" rx="74" ry="56" fill="${C.white}"/>
      <path d="M74 136 C90 128 126 132 138 146 C128 172 92 176 74 136 Z" fill="${C.cream}"/>
      <path d="M150 86 C150 64 162 52 166 64 C170 50 182 52 180 68 C188 64 192 76 182 84 Z" fill="${C.english}"/>
      <circle cx="166" cy="104" r="28" fill="${C.white}"/>
      <path d="M192 100 L210 108 L192 116 Z" fill="${C.savanna}"/>
      <path d="M182 122 C186 136 176 140 172 128 Z" fill="${C.english}"/>
    </g>
    <circle cx="172" cy="98" r="5" fill="${o}"/>
  </svg>`;
}

/** What holds the items. Hens hold nothing: their legs are the items. */
export const CONTAINERS = {
  plate: { fill: C.white, radius: '50%' },
  basket: { fill: '#C98A4B', radius: '20px 20px 60px 60px' },
  box: { fill: C.savanna, radius: '18px' },
  nest: { fill: '#B07A45', radius: '50% 50% 46% 46%' },
  hen: null,
};

/** Two rows wherever it helps, so each item stays big enough to count: 3–4 → 2 across, 5–6 → 3, 10 → 5. */
const columns = (per) => (per <= 2 ? per : per <= 4 ? 2 : per <= 6 ? 3 : 5);

/** One group, `width` px wide: a lit group glows and carries its running total. */
export function group({ item, container, per, lit = false, badge = '', width }) {
  if (container === 'hen') return `<div style="width:${width}px">${hen({ lit, badge })}</div>`;
  const box = CONTAINERS[container];
  const cols = columns(per), size = Math.floor((width - 44) / cols);
  return `<div style="width:${width}px;display:flex;flex-direction:column;align-items:center;gap:14px">
    <div style="height:64px">${badge ? `<span class="baloo" style="display:inline-grid;place-items:center;width:64px;height:64px;border-radius:50%;
      background:${o};color:${C.white};font-weight:800;font-size:44px;line-height:1;padding-top:6px">${badge}</span>` : ''}</div>
    <div style="width:${width}px;box-sizing:border-box;padding:14px;border-radius:${box.radius};background:${box.fill};
         border:${lit ? 12 : 7}px solid ${lit ? C.savanna : o};box-shadow:0 12px 0 rgba(29,43,83,.25);
         display:grid;grid-template-columns:repeat(${cols},${size}px);justify-content:center;gap:4px">
      ${Array.from({ length: per }, () => `<div style="width:${size}px;height:${size}px">${ITEMS[item]}</div>`).join('')}
    </div></div>`;
}

/** A row of `count` groups centred across the safe area, from `top`. */
export function groupRow({ item = 'legs', container = 'hen', per = 2, count, lit = 0, badges = [], top = 700 }) {
  const gap = 24, width = Math.min(container === 'hen' ? (count > 2 ? 320 : 400) : 420, Math.floor((1000 - gap * (count - 1)) / count));
  return `<div style="position:absolute;top:${top}px;left:40px;right:40px;display:flex;justify-content:center;align-items:flex-end;gap:${container === 'hen' ? 10 : gap}px">
    ${Array.from({ length: count }, (_, i) => group({ item, container, per, lit: i < lit, badge: badges[i] ?? '', width })).join('')}
  </div>`;
}
