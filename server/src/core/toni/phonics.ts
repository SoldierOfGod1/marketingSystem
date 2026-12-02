/**
 * Toni's phonics lesson: one letter, its sound, and three words that start
 * with it.
 *
 * The model only picks the letter (and the YouTube text). Every word, picture
 * and spoken sound comes from the table below, checked by hand, so a model
 * slip cannot teach that "knife" starts with /k/ or that "orange" starts with
 * the letter's name.
 *
 * `sound` is written for Zuri's voice, not for the screen: "buh", "sss",
 * "mmm" — the way a teacher says the sound. The script's voice style tells
 * her to say it as the sound, not as the letter's name.
 */
import { z } from "zod";
import type { Frame, ShortScript } from "./lesson.js";

interface Letter {
  /** What Zuri says for the sound. */
  sound: string;
  /** Words, each with the picture drawn for it. */
  words: Array<[word: string, picture: string]>;
  /** x is heard at the end of a word, not the start. */
  ends?: true;
}

export const LETTERS: Record<string, Letter> = {
  a: { sound: "ah", words: [["ant", "🐜"], ["apple", "🍎"], ["alligator", "🐊"]] },
  b: { sound: "buh", words: [["ball", "⚽"], ["banana", "🍌"], ["bus", "🚌"]] },
  c: { sound: "kuh", words: [["cat", "🐱"], ["car", "🚗"], ["cake", "🎂"]] },
  d: { sound: "duh", words: [["dog", "🐶"], ["duck", "🦆"], ["drum", "🥁"]] },
  e: { sound: "eh", words: [["egg", "🥚"], ["elephant", "🐘"], ["envelope", "✉️"]] },
  f: { sound: "fff", words: [["fish", "🐟"], ["frog", "🐸"], ["fox", "🦊"]] },
  g: { sound: "guh", words: [["goat", "🐐"], ["guitar", "🎸"], ["gift", "🎁"]] },
  h: { sound: "huh", words: [["hat", "🎩"], ["horse", "🐴"], ["house", "🏠"]] },
  i: { sound: "ih", words: [["insect", "🐞"], ["ink", "🖋️"], ["ill", "🤒"]] },
  j: { sound: "juh", words: [["jeans", "👖"], ["juice", "🧃"], ["jacket", "🧥"]] },
  k: { sound: "kuh", words: [["kite", "🪁"], ["key", "🔑"], ["kangaroo", "🦘"]] },
  l: { sound: "lll", words: [["lion", "🦁"], ["leaf", "🍃"], ["lemon", "🍋"]] },
  m: { sound: "mmm", words: [["moon", "🌙"], ["mouse", "🐭"], ["monkey", "🐵"]] },
  n: { sound: "nnn", words: [["nose", "👃"], ["nut", "🥜"], ["night", "🌃"]] },
  o: { sound: "aw", words: [["octopus", "🐙"], ["ox", "🐂"], ["olive", "🫒"]] },
  p: { sound: "puh", words: [["pig", "🐷"], ["pizza", "🍕"], ["pen", "🖊️"]] },
  q: { sound: "kwuh", words: [["queen", "👑"], ["question", "❓"], ["quack", "🦆"]] },
  r: { sound: "rrr", words: [["rabbit", "🐰"], ["rainbow", "🌈"], ["rocket", "🚀"]] },
  s: { sound: "sss", words: [["sun", "☀️"], ["snake", "🐍"], ["sock", "🧦"]] },
  t: { sound: "tuh", words: [["tiger", "🐯"], ["tree", "🌳"], ["tomato", "🍅"]] },
  u: { sound: "uh", words: [["umbrella", "☂️"], ["up", "⬆️"], ["upside down", "🙃"]] },
  v: { sound: "vvv", words: [["van", "🚐"], ["violin", "🎻"], ["volcano", "🌋"]] },
  w: { sound: "wuh", words: [["watermelon", "🍉"], ["worm", "🪱"], ["web", "🕸️"]] },
  x: { sound: "ks", words: [["fox", "🦊"], ["box", "📦"], ["six", "6️⃣"]], ends: true },
  y: { sound: "yuh", words: [["yo-yo", "🪀"], ["yellow", "💛"], ["yawn", "🥱"]] },
  z: { sound: "zzz", words: [["zebra", "🦓"], ["zero", "0️⃣"], ["zip", "🤐"]] },
};

const NO_ANGLES = (s: string): boolean => !/[<>]/.test(s);

export const PhonicsPlanSchema = z.object({
  kind: z.literal("phonics"),
  letter: z.string().trim().toLowerCase().regex(/^[a-z]$/, "one letter, a to z"),
  title: z.string().min(10).max(100).refine(NO_ANGLES),
  description: z.string().min(10).max(1500).refine(NO_ANGLES),
  tags: z.array(z.string().min(2).max(30)).max(10),
});
export type PhonicsPlan = z.infer<typeof PhonicsPlanSchema>;

/** Added to Zuri's usual style: say "buh" as the sound, not as a word. */
export const PHONICS_STYLE =
  " When a letter's sound is written like buh, sss or mmm, say only that short phonics sound, the way a teacher does, never the letter's name.";

const ON_SCREEN: Record<string, string> = { c: "k", q: "kw", x: "ks" };

const cap = (s: string): string => s[0]!.toUpperCase() + s.slice(1);

export function buildPhonics(plan: PhonicsPlan, slug: string): ShortScript {
  const l = plan.letter, L = l.toUpperCase();
  const { sound, words, ends } = LETTERS[l]!;
  // On screen the sound is written the way phonics books write it: /b/, /k/.
  const shown = `/${ON_SCREEN[l] ?? l}/`;
  const look = (word: string, emoji: string): Frame => ({ scene: "word", letter: l, word, emoji, ends: !!ends });

  return {
    slug,
    subject: "english",
    title: plan.title,
    description: plan.description,
    tags: plan.tags,
    madeForKids: true,
    voiceStyle: PHONICS_STYLE,
    segments: [
      { say: `Can you guess the sound ${L} makes? Today's letter is ${L}!`, frames: [{ scene: "letter", letter: l, caption: "Today's letter" }] },
      { say: `This is big ${L}... and this is little ${L}.`, frames: [{ scene: "letter", letter: l, caption: `Big ${L}, little ${l}`, labels: true }] },
      {
        say: `${L} says ${sound}. ${cap(sound)}... ${sound}... ${sound}!`,
        frames: [{ scene: "sound", letter: l, shown }],
      },
      ...words.map(([word, picture]) => ({
        say: ends ? `${cap(word)}! ${cap(word)} ends with ${sound}.` : `${cap(sound)}... ${sound}... ${word}!`,
        frames: [look(word, picture)],
      })),
      {
        say: `Now you say it! ${words.map(([w]) => w).join("... ")}!`,
        frames: [{ scene: "review", letter: l, words: words.map(([word, emoji]) => ({ word, emoji })), ends: !!ends }],
      },
      {
        say: ends ? `Can you think of another word that ends with ${sound}?` : `Can you find something that starts with ${sound}?`,
        frames: [{ scene: "find", letter: l, shown, ends: !!ends }],
      },
      { say: "Learn something new tomorrow!", frames: [{ scene: "end" }], hold: 1.5 },
    ],
  };
}
