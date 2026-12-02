/**
 * Toni's lesson builder.
 *
 * The model chooses a story (who, where, what is counted, how many); this
 * file writes every spoken line and every number on screen from it. So the
 * skip count, the answer and the equation can never disagree, and a model
 * slip cannot teach a child that 4 × 3 is 11.
 *
 * The script it returns is the same shape video/make.mjs already renders.
 */
import { z } from "zod";
import { buildExplainer, ExplainerPlanSchema } from "./explainer.js";
import { buildPhonics, PhonicsPlanSchema } from "./phonics.js";

export const ITEMS = ["apple", "orange", "egg", "star", "sweet", "ball", "legs"] as const;
export const CONTAINERS = ["plate", "basket", "box", "nest", "hen"] as const;

const NO_ANGLES = (s: string): boolean => !/[<>]/.test(s);

/** Within what the scenes draw legibly: up to 4 groups, up to 6 (or 10) in each. */
export const GroupsPlanSchema = z.object({
  kind: z.literal("groups"),
  name: z.string().min(1).max(20).regex(/^[\p{L} '-]+$/u),
  place: z.string().min(3).max(40).refine(NO_ANGLES),
  item: z.enum(ITEMS),
  container: z.enum(CONTAINERS),
  groups: z.number().int().min(2).max(4),
  per: z.number().int().refine((n) => (n >= 2 && n <= 6) || n === 10, "per must be 2–6 or 10"),
  title: z.string().min(10).max(100).refine(NO_ANGLES),
  description: z.string().min(10).max(1500).refine(NO_ANGLES),
  tags: z.array(z.string().min(2).max(30)).max(10),
}).refine((p) => p.per !== 10 || p.groups <= 2, { message: "ten in a group fits only with 2 groups", path: ["groups"] });
export type GroupsPlan = z.infer<typeof GroupsPlanSchema>;

/** A maths "groups of" lesson, an English phonics one, or a science explainer. */
export const LessonPlanSchema = z.union([GroupsPlanSchema, PhonicsPlanSchema, ExplainerPlanSchema]);
export type LessonPlan = z.infer<typeof LessonPlanSchema>;

export interface Frame { scene: string; share?: number; [key: string]: unknown }
/**
 * `part` groups the lines Zuri records in one voice request; a long video is
 * recorded a chapter at a time. `chapter` starts a YouTube chapter there.
 */
export interface Segment { say: string; frames: Frame[]; hold?: number; part?: number; chapter?: string }
export interface ShortScript {
  slug: string;
  subject: "maths" | "english" | "science";
  title: string;
  description: string;
  tags: string[];
  madeForKids: true;
  /** "wide" is a 16:9 long video; without it, a 9:16 Short. */
  format?: "wide";
  /** Added to Zuri's voice style for this Short only. */
  voiceStyle?: string;
  /** A translation: the slug whose pictures it shares. */
  basedOn?: string;
  language?: string;
  /** English words drawn on screen, and what replaces them. */
  words?: Record<string, string>;
  segments: Segment[];
}

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty"];

export function numberWord(n: number): string {
  if (n < 20) return ONES[n]!;
  const t = TENS[Math.floor(n / 10)]!;
  return n % 10 ? `${t}-${ONES[n % 10]}` : t;
}

const cap = (s: string): string => s[0]!.toUpperCase() + s.slice(1);
const ORDINAL_PLURAL: Record<number, string> = { 2: "twos", 3: "threes", 4: "fours", 5: "fives", 6: "sixes", 10: "tens" };
const CONTAINER_PLURAL: Record<string, string> = { plate: "plates", basket: "baskets", box: "boxes", nest: "nests", hen: "chickens" };
const ITEM_PLURAL: Record<string, string> = {
  apple: "apples", orange: "oranges", egg: "eggs", star: "stars", sweet: "sweets", ball: "balls", legs: "legs",
};

export function buildShort(input: LessonPlan, slug: string): ShortScript {
  if (input.kind === "phonics") return buildPhonics(input, slug);
  if (input.kind === "explainer") return buildExplainer(input, slug);
  return buildGroups(input, slug);
}

function buildGroups(input: GroupsPlan, slug: string): ShortScript {
  // A hen has two legs, whatever a plan asks for; a container other than a
  // hen never holds "legs".
  const plan: GroupsPlan = input.container === "hen"
    ? { ...input, item: "legs", per: 2 }
    : { ...input, item: input.item === "legs" ? "apple" : input.item };
  const { groups: g, per: p, name, place } = plan;
  const total = g * p;
  const items = ITEM_PLURAL[plan.item]!, boxes = CONTAINER_PLURAL[plan.container]!;
  const look = { item: plan.item, container: plan.container, per: p };
  const running = Array.from({ length: g }, (_, i) => String((i + 1) * p));
  const isHen = plan.container === "hen";

  const hook = isHen
    ? `Can you count faster than Zuri? ${name} has ${numberWord(g)} chickens ${place}.`
    : `Can you count faster than Zuri? ${name} has ${numberWord(g)} ${boxes} ${place}, with ${numberWord(p)} ${items} on each.`;
  const each = isHen
    ? "Each chicken has two legs. How many legs altogether?"
    : `Each one has ${numberWord(p)} ${items}. How many ${items} altogether?`;
  const question = isHen ? `${g} chickens.<br>How many legs?` : `${g} ${boxes} of ${p}.<br>How many ${items}?`;
  const challengeGroups = g > 2 ? g - 1 : g + 1;

  const countFrames: Frame[] = [
    { scene: "count", title: `Count in ${ORDINAL_PLURAL[p]}!`, ...look, groups: g, lit: 0, badges: [], total: "", share: 1.6 },
    ...running.map((_, i): Frame => ({
      scene: "count", title: `Count in ${ORDINAL_PLURAL[p]}!`, ...look, groups: g, lit: i + 1,
      badges: running.slice(0, i + 1), total: running.slice(0, i + 1).join(" … "), ...(i === g - 1 ? { share: 1.3 } : {}),
    })),
  ];

  return {
    slug,
    subject: "maths",
    title: plan.title,
    description: plan.description,
    tags: plan.tags,
    madeForKids: true,
    segments: [
      { say: hook, frames: [{ scene: "hook", question, ...look, groups: g }] },
      { say: each, frames: [{ scene: "count", title: isHen ? "Each chicken has 2 legs" : `${p} ${items} on each`, ...look, groups: g, lit: 0, badges: [], total: "?" }] },
      { say: "Think... three... two... one!", frames: [{ scene: "countdown", n: 3, share: 1.6 }, { scene: "countdown", n: 2 }, { scene: "countdown", n: 1 }] },
      { say: `Let's count in ${ORDINAL_PLURAL[p]}: ${running.map(Number).map(numberWord).join("... ")}!`, frames: countFrames },
      {
        say: `${cap(numberWord(total))} ${items}! ${cap(numberWord(g))} groups of ${numberWord(p)} is ${numberWord(total)}. ` +
          `So, ${numberWord(g)} times ${numberWord(p)} equals ${numberWord(total)}.`,
        frames: [{ scene: "answer", line: `${total} ${items}!`, equation: `${g} × ${p} = ${total}`, ...look, groups: g }],
      },
      {
        say: isHen ? `Can you count the legs on ${numberWord(challengeGroups)} chickens?`
          : `Can you count the ${items} on ${numberWord(challengeGroups)} ${boxes}?`,
        frames: [{ scene: "challenge", question: `How many ${items}<br>on ${challengeGroups} ${boxes}?`, ...look, groups: challengeGroups }],
      },
      { say: "Learn something new tomorrow!", frames: [{ scene: "end" }], hold: 1.5 },
    ],
  };
}
