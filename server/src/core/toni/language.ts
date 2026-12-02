/**
 * The week's videos in other South African languages. Pictures, numbers and
 * timing come from the English script; only its words are translated.
 */
import { complete } from "../claude.js";
import { buildShort, type Frame, type ShortScript } from "./lesson.js";
import { buildLong } from "./longform.js";
import type { WeekItem } from "./week.js";

interface Language {
  name: string;
  /** Added to the translator's brief. */
  note: string;
  /** Publishing after the English video, an hour apart, so the four don't land together. */
  hoursLater: number;
  /** English words drawn on screen by the scenes, and what replaces them. */
  words: Record<string, string>;
}

export const LANGUAGES = {
  af: {
    name: "Afrikaans", note: "", hoursLater: 1,
    words: {
      SCIENCE: "WETENSKAP", MATHS: "WISKUNDE", "Think!": "Dink!", "Wow!": "Sjoe!", "Now you know!": "Nou weet jy!", "Your turn!": "Jou beurt!",
      "Tell someone at home!": "Vertel iemand by die huis!", "Learn something new tomorrow!": "Leer môre iets nuuts!", "Question ": "Vraag ", " of ": " van ",
    },
  },
  st: {
    name: "Southern Sotho (Sesotho)", note: "Use South African Sesotho spelling throughout (ya, jwale, tshwara), not Lesotho spelling.", hoursLater: 2,
    words: {
      SCIENCE: "SAENSE", MATHS: "DIPALO", "Think!": "Nahana!", "Wow!": "Hele!", "Now you know!": "Jwale o a tseba!", "Your turn!": "Ke nako ya hao!",
      "Tell someone at home!": "Bolella motho hae!", "Learn something new tomorrow!": "Ithute ho hong ho hotjha hosane!", "Question ": "Potso ", " of ": " ho ",
    },
  },
  zu: {
    name: "isiZulu", note: "", hoursLater: 3,
    words: {
      SCIENCE: "ISAYENSI", MATHS: "IZIBALO", "Think!": "Cabanga!", "Wow!": "Hhayi bo!", "Now you know!": "Manje uyazi!", "Your turn!": "Yithuba lakho!",
      "Tell someone at home!": "Tshela umuntu ekhaya!", "Learn something new tomorrow!": "Funda okusha kusasa!", "Question ": "Umbuzo ", " of ": " ku-",
    },
  },
} as const satisfies Record<string, Language>;

export type LanguageCode = keyof typeof LANGUAGES;
export type Ask = (system: string, prompt: string) => Promise<string>;

const MODEL = "claude-sonnet-5-5";
const MAX_TOKENS = 8000;
const ATTEMPTS = 2;
const HOUR_MS = 3_600_000;
const FRAME_TEXT = ["question", "caption", "answer", "title", "heading", "line"] as const;

const system = ({ name, note }: Language): string => `You translate lines from a children's video into ${name} for South African children aged 6 to 9.
Write the way a warm teacher speaks to a child: natural, simple words, not word for word. Spoken lines are read aloud, so numbers in them stay as words.
Keep the names of people and of Zuri. Keep digits, emoji, "...", and any <br> exactly where they belong. ${note}
You are given a JSON array of strings. Reply with ONE JSON array of the same length, in the same order, and nothing else.`;

const ask: Ask = async (sys, prompt) => {
  const result = await complete({ system: sys, prompt, model: MODEL, maxTokens: MAX_TOKENS });
  if (result.mode === "mock") throw new Error("Claude is not reachable, so nothing was translated");
  return result.text;
};

const frameTexts = (f: Frame): string[] => FRAME_TEXT.flatMap((k) => (typeof f[k] === "string" ? [f[k]] : []));

/** Every word of a script a viewer sees or hears, in a fixed order. */
export function scriptTexts(s: ShortScript): string[] {
  return [
    s.title, s.description, ...s.tags,
    ...s.segments.flatMap((seg) => [seg.say, ...(seg.chapter ? [seg.chapter] : []), ...seg.frames.flatMap(frameTexts)]),
  ];
}

/** YouTube refuses titles over 100 characters, and a translation can swell
 *  past what the English title kept under the limit. The " | channel" suffix
 *  goes first; whole words from the end after that. */
const TITLE_MAX = 100;
export function fitTitle(title: string): string {
  if (title.length <= TITLE_MAX) return title;
  const bare = title.includes(" | ") ? title.slice(0, title.lastIndexOf(" | ")) : title;
  if (bare.length <= TITLE_MAX) return bare;
  const cut = bare.slice(0, TITLE_MAX);
  const space = cut.lastIndexOf(" ");
  return (space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).trim();
}

/** The same script with `texts` put back, in the order scriptTexts took them out. */
export function withTexts(s: ShortScript, texts: readonly string[]): ShortScript {
  let at = 0;
  const next = (): string => texts[at++]!;
  const frame = (f: Frame): Frame => FRAME_TEXT.reduce((out, k) => (typeof f[k] === "string" ? { ...out, [k]: next() } : out), f);
  const title = fitTitle(next());
  const description = next();
  const tags = s.tags.map(next);
  const segments = s.segments.map((seg) => ({
    ...seg, say: next(), ...(seg.chapter ? { chapter: next() } : {}), frames: seg.frames.map(frame),
  }));
  return { ...s, title, description, tags, segments };
}

const usable = (reply: unknown, wanted: number): reply is string[] =>
  Array.isArray(reply) && reply.length === wanted && reply.every((t) => typeof t === "string" && t.trim().length > 0);

export async function translateScript(script: ShortScript, code: LanguageCode, reply: Ask = ask): Promise<ShortScript> {
  const language = LANGUAGES[code];
  const source = scriptTexts(script);
  let trouble = "";
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const text = await reply(system(language), `${JSON.stringify(source)}${trouble}`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1));
    } catch {
      trouble = "\n\nThe last reply was not valid JSON.";
      continue;
    }
    if (usable(parsed, source.length)) {
      const tags = parsed.slice(2, 2 + script.tags.length).map((t) => t.slice(0, 30));
      const translated = withTexts(script, [...parsed.slice(0, 2), ...tags, ...parsed.slice(2 + script.tags.length)]);
      return { ...translated, slug: `${script.slug}-${code}`, basedOn: script.slug, language: code, words: language.words };
    }
    trouble = `\n\nThe last reply did not have exactly ${source.length} strings.`;
  }
  throw new Error(`no usable ${language.name} translation of ${script.slug}`);
}

/** A letter lesson doesn't carry across (C is a click in isiZulu), so phonics days show an explainer. */
export function englishScript(item: WeekItem, spare: WeekItem): ShortScript {
  const { slug, plan } = item.plan.kind === "phonics" ? spare : item;
  return plan.kind === "long" ? buildLong(plan, slug) : buildShort(plan, slug);
}

export const languageTime = (publishAt: string, code: LanguageCode): Date =>
  new Date(Date.parse(publishAt) + LANGUAGES[code].hoursLater * HOUR_MS);

/** Uploads wait for the Saturday before, so the Gemini pictures can arrive first. */
export const uploadFrom = (monday: string): number => Date.parse(`${monday}T00:00:00.000Z`) - 2 * 24 * HOUR_MS;
