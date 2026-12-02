/**
 * Toni's week: Shorts Monday, Tuesday, Thursday and Friday, one long video on
 * Wednesday, each public at 15:30 SAST.
 *
 * Plans are made here and written to video/plans/week-<monday>.json, the same
 * file a week written by hand uses. That file is also the channel's memory:
 * the questions, letters and sums it holds are not repeated.
 *
 * Nobody reads these scripts before they are scheduled, so every explainer
 * passes a fact check on a stronger model. One that fails twice is left out
 * and reported; a gap in the week is better than teaching a child something
 * wrong.
 */
import { LETTERS } from "./phonics.js";
import { spokenSeconds, type ExplainerPlan } from "./explainer.js";
import type { LessonPlan } from "./lesson.js";
import type { LongPlan } from "./longform.js";
import { baseSlug } from "./slug.js";

/** `clip`: a weekend Short cut from the week's long video, one of its questions, at no planning or fact-check cost. */
export type SlotKind = "clip" | "explainer" | "groups" | "long" | "phonics";
/** `pick`: which of the long video's questions a clip reuses. */
export interface Slot { date: string; kind: SlotKind; publishAt: string; pick?: number }
export type WeekItem = { slug: string; publishAt: string; plan: LessonPlan | LongPlan };
export interface WeekPlan { about: string; items: WeekItem[] }
/** `lessons` is what the channel's numbers say so far (see performance.ts); empty until they say anything. */
/** `counted`: what the latest counting Shorts counted, newest last, so the next one counts something else. */
export interface History { questions: string[]; lastLetter?: string; sums: string[]; weeks: number; lessons?: string; counted?: string[] }
export interface WeekDeps {
  plan: (idea: string, previous?: LessonPlan) => Promise<LessonPlan>;
  check: (plan: ExplainerPlan) => Promise<string[]>;
  /** A stronger title for a Short, or null to keep its own (see titles.ts). Optional, and never fatal. */
  grade?: (plan: LessonPlan) => Promise<string | null>;
}

const SAST_OFFSET_MS = 2 * 3600_000; // South Africa has no daylight saving.
const DAY_MS = 86_400_000;
const WEEKDAY_UTC = "T13:30:00.000Z"; // 15:30 SAST, home from school
const WEEKEND_UTC = "T07:00:00.000Z"; // 09:00 SAST, as slot.ts
const MIN_LEAD_MS = 15 * 60_000;
const LONG_QUESTIONS = 4;
/** Questions asked for, at most, to fill the long video when some fail their fact check. */
const LONG_TRIES = LONG_QUESTIONS + 2;
/** Rounds of "make it shorter" before a weekday explainer is dropped. */
const SHORTEN_TRIES = 2;
/** How many recently counted things a new counting Short must avoid. */
const RECENT_COUNTED = 4;
/** A weekday explainer runs under this, or it is sent back to be shortened. */
export const BRIEF_MAX_S = 30;
/**
 * What children rewatch leads the week: the first numbers (Nov 2026) had
 * counting and phonics Shorts viewed 150–200% on average, explainers 10–20%.
 * So three counting or phonics Shorts, one brief explainer, the long video on
 * Wednesday, and two of its questions again as weekend Shorts.
 */
const DAYS: Array<[number, SlotKind, number?]> = [
  [0, "phonics"], [1, "groups"], [2, "long"], [3, "explainer"], [4, "groups"], [5, "clip", 0], [6, "clip", 1],
];
/** Planned slots a week, for the theme rotation; kept at five so adding clips does not shift the subjects. */
const THEMED_SLOTS = 5;
/** A different subject each time, so the channel does not repeat itself. */
export const THEMES = ["Our Bodies", "Animals", "Space", "Weather", "Food", "Plants", "The Sea", "Insects", "Sound and Light", "Our Earth"];

const LONG_TITLE_MAX = 100;
const LONG_TAGS_MAX = 15;

const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const midnight = (date: string): number => Date.parse(`${date}T00:00:00.000Z`);

/** The Monday whose week should be filled; `planned` is whether this week already has a plan. */
export function targetMonday(now: Date, planned: boolean): string {
  const local = now.getTime() + SAST_OFFSET_MS;
  const today = midnight(iso(local));
  const fromMonday = (new Date(today).getUTCDay() + 6) % 7; // Monday 0 … Sunday 6
  const thisMonday = today - fromMonday * DAY_MS;
  // Monday to Thursday with no plan means the weekend run was missed.
  return iso(fromMonday <= 3 && !planned ? thisMonday : thisMonday + 7 * DAY_MS);
}

export function slotsFor(monday: string): Slot[] {
  return DAYS.map(([offset, kind, pick]) => {
    const date = iso(midnight(monday) + offset * DAY_MS);
    const time = offset >= 5 ? WEEKEND_UTC : WEEKDAY_UTC;
    return { date, kind, publishAt: new Date(`${date}${time}`).toISOString(), ...(pick === undefined ? {} : { pick }) };
  });
}

/** The week's slots with no plan yet, and still far enough off to schedule. */
export function missingSlots(monday: string, week: WeekPlan | null, now: Date): Slot[] {
  const taken = new Set((week?.items ?? []).map((i) => new Date(i.publishAt).toISOString()));
  return slotsFor(monday).filter((s) => !taken.has(s.publishAt) && Date.parse(s.publishAt) - now.getTime() >= MIN_LEAD_MS);
}

export function historyFrom(weeks: WeekPlan[]): History {
  const items = weeks.flatMap((w) => w.items).sort((a, b) => a.publishAt.localeCompare(b.publishAt));
  const plans = items.map((i) => i.plan);
  const letters = plans.flatMap((p) => (p.kind === "phonics" ? [p.letter] : []));
  const lastLetter = letters.at(-1);
  return {
    questions: plans.flatMap((p) => (p.kind === "explainer" ? [p.question] : p.kind === "long" ? p.questions.map((q) => q.question) : [])),
    ...(lastLetter ? { lastLetter } : {}),
    sums: plans.flatMap((p) => (p.kind === "groups" ? [`${p.groups}x${p.per}`] : [])),
    counted: recentCounted(plans),
    weeks: weeks.length,
  };
}

/** The things the latest counting Shorts counted, each once, newest last. */
function recentCounted(plans: Array<LessonPlan | LongPlan>): string[] {
  const things = plans.flatMap((p) => (p.kind === "groups" ? [p.container === "hen" ? "chicken legs" : p.item] : []));
  return [...new Set(things.reverse())].slice(0, RECENT_COUNTED).reverse();
}

/** The next letter Toni has words for, wrapping after the last. */
export function nextLetter(last: string | undefined): string {
  const letters = Object.keys(LETTERS).sort();
  const at = last ? letters.indexOf(last) : -1;
  return letters[(at + 1) % letters.length]!;
}

export function ideaFor(kind: Exclude<SlotKind, "long" | "clip">, history: History, theme: string, brief = false): string {
  if (kind === "phonics") return `Phonics Short for the letter "${nextLetter(history.lastLetter)}".`;
  const lessons = history.lessons ? ` ${history.lessons}` : "";
  const avoid = history.counted?.length ? ` Count something new, not: ${history.counted.join(", ")}.` : "";
  if (kind === "groups") return `Maths "groups of" Short with a new story. Avoid these sums: ${history.sums.join(", ") || "none yet"}.${avoid}${lessons}`;
  const short = brief
    ? `Keep it under ${BRIEF_MAX_S} seconds: 3 steps, and about 40 spoken words in all, one short sentence a line. The hook opens with the wow, the most surprising part. `
    : "";
  return `A science explainer: a real question curious children ask about ${theme}. `
    + `It must not repeat or nearly repeat any of these: ${history.questions.join(" | ") || "none yet"}. `
    + short
    + `Give every step and the wow fact 2 or 3 pictures that show what is being said.${lessons}`;
}

/** One long video from its explainers. Written here so each has a fair title and chapter list. */
export function composeLong(questions: ExplainerPlan[], theme: string): LongPlan {
  const heading = `${questions.length} Big Questions About ${theme}!`;
  const suffix = " | Science for Kids";
  const withFirst = `${heading} ${questions[0]!.question}${suffix}`;
  const asked = questions.map((q) => q.question).join(" ");
  return {
    kind: "long",
    heading,
    questions,
    title: withFirst.length <= LONG_TITLE_MAX ? withFirst : `${heading}${suffix}`,
    description: `${asked} Zuri the chameleon answers ${questions.length} big questions curious kids ask about ${theme.toLowerCase()}, with simple steps, silly jokes and a WOW fact for each one. Perfect for children aged 4 to 9, at home or in the classroom.\nLearn something new every day with Zuri the chameleon.`,
    tags: [...new Set(["science for kids", "questions kids ask", ...questions.flatMap((q) => q.tags)])].slice(0, LONG_TAGS_MAX),
  };
}

/** The plan marked brief, if it fits the limit; throws if it does not. */
function asBrief(plan: ExplainerPlan): ExplainerPlan {
  const marked = { ...plan, brief: true };
  const seconds = Math.round(spokenSeconds(marked));
  if (seconds > BRIEF_MAX_S) throw new Error(`still too long: about ${seconds} seconds, the limit is ${BRIEF_MAX_S}`);
  return marked;
}

/** A weekday explainer over the limit goes back once, saying how long it runs. Checked before the dearer fact check. */
async function shortened(plan: ExplainerPlan, deps: WeekDeps): Promise<ExplainerPlan> {
  let current = plan;
  for (let round = 0; round <= SHORTEN_TRIES; round++) {
    const seconds = Math.round(spokenSeconds({ ...current, brief: true }));
    if (seconds <= BRIEF_MAX_S) return { ...current, brief: true };
    if (round === SHORTEN_TRIES) break;
    const revised = await deps.plan(
      `This runs about ${seconds} seconds; it must be under ${BRIEF_MAX_S} seconds. Use 3 steps and cut every line to one short sentence of under 10 words. Keep the facts and the question.`,
      current,
    );
    if (revised.kind !== "explainer") throw new Error("the shortened plan changed kind");
    current = revised;
  }
  return asBrief(current);
}

/** A checked explainer, sent back once with what the checker found. Throws if it still fails. */
async function checkedExplainer(idea: string, deps: WeekDeps, brief = false): Promise<ExplainerPlan> {
  const planned = await expectKind(idea, "explainer", deps);
  const first = brief ? await shortened(planned, deps) : planned;
  const problems = await deps.check(first);
  if (!problems.length) return first;
  const revised = await deps.plan(`Correct these fact-check problems and change nothing else: ${problems.join(" ")}`, first);
  if (revised.kind !== "explainer") throw new Error("the corrected plan changed kind");
  const left = await deps.check(revised);
  if (left.length) throw new Error(`fact check failed: ${left.join(" ")}`);
  return brief ? asBrief(revised) : revised;
}

async function expectKind<K extends LessonPlan["kind"]>(idea: string, kind: K, deps: WeekDeps): Promise<Extract<LessonPlan, { kind: K }>> {
  const plan = await deps.plan(idea);
  if (plan.kind !== kind) throw new Error(`asked for ${kind}, got ${plan.kind}`);
  return plan as Extract<LessonPlan, { kind: K }>;
}

/** The week's long video, the latest planned, from this run or an earlier one. */
function latestLong(items: WeekItem[]): LongPlan | undefined {
  return [...items].reverse().map((i) => i.plan).find((p): p is LongPlan => p.kind === "long");
}

async function planSlot(slot: Slot, history: History, theme: string, deps: WeekDeps, planned: WeekItem[]): Promise<LessonPlan | LongPlan> {
  if (slot.kind === "clip") {
    const question = latestLong(planned)?.questions[slot.pick ?? 0];
    if (!question) throw new Error("no long video this week to cut a weekend Short from");
    return question;
  }
  if (slot.kind === "explainer") return checkedExplainer(ideaFor("explainer", history, theme, true), deps, true);
  if (slot.kind !== "long") return expectKind(ideaFor(slot.kind, history, theme), slot.kind, deps);
  // One question failing its fact check costs that question, not the whole video (and the weekend clips cut from it).
  const questions: ExplainerPlan[] = [];
  const dropped: string[] = [];
  for (let tries = 0; tries < LONG_TRIES && questions.length < LONG_QUESTIONS; tries++) {
    const asked = { ...history, questions: [...history.questions, ...questions.map((q) => q.question)] };
    try {
      questions.push(await checkedExplainer(ideaFor("explainer", asked, theme), deps));
    } catch (err) {
      dropped.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (questions.length < LONG_QUESTIONS) throw new Error(`only ${questions.length} of ${LONG_QUESTIONS} questions passed: ${dropped.join(" | ")}`);
  return composeLong(questions, theme);
}

/** The plan with the grader's stronger title, if it offers one. A grader failure keeps the plan as it is. */
async function graded(plan: LessonPlan | LongPlan, deps: WeekDeps): Promise<LessonPlan | LongPlan> {
  if (plan.kind === "long" || !deps.grade) return plan;
  try {
    const title = await deps.grade(plan);
    return title ? { ...plan, title } : plan;
  } catch {
    return plan;
  }
}

/** The history with one more plan in it, so a week does not repeat itself. */
function remember(history: History, plan: LessonPlan | LongPlan): History {
  const added = historyFrom([{ about: "", items: [{ slug: "", publishAt: "", plan }] }]);
  return {
    ...history,
    ...(added.lastLetter ? { lastLetter: added.lastLetter } : {}),
    questions: [...history.questions, ...added.questions],
    sums: [...history.sums, ...added.sums],
    counted: recentCounted([...(history.counted ?? []).map(asCounted), plan]),
  };
}

/** A remembered thing as a stand-in counting plan, so recentCounted reads both alike. */
const asCounted = (item: string): LessonPlan =>
  ({ kind: "groups", item, container: item === "chicken legs" ? "hen" : "box" }) as LessonPlan;

/**
 * Plans the slots in turn. A slot that fails is reported, not fatal; the rest of the week still goes out.
 * `existing` is what the week's file already holds, so a weekend clip can be cut from a long video planned in an earlier run.
 */
export async function planWeek(
  slots: Slot[], history: History, deps: WeekDeps, existing: WeekItem[] = [],
): Promise<{ items: WeekItem[]; failed: Array<{ date: string; reason: string }> }> {
  const items: WeekItem[] = [];
  const failed: Array<{ date: string; reason: string }> = [];
  let known = history;
  for (const [i, slot] of slots.entries()) {
    const theme = THEMES[(history.weeks * THEMED_SLOTS + i) % THEMES.length]!;
    try {
      const plan = await graded(await planSlot(slot, known, theme, deps, [...existing, ...items]), deps);
      items.push({ slug: baseSlug(plan, slot.date), publishAt: slot.publishAt, plan });
      if (slot.kind !== "clip") known = remember(known, plan);
    } catch (err) {
      failed.push({ date: slot.date, reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return { items, failed };
}

/** The week's file, with `extra` added and kept in date order. */
export function weekFor(monday: string, week: WeekPlan | null, extra: WeekItem[]): WeekPlan {
  return {
    about: `Week of ${monday}: phonics Mon, counting Tue and Fri, a long video Wed, a brief explainer Thu, two Shorts from the long video Sat and Sun. Weekdays 15:30 SAST, weekends 09:00. Planned by Toni; explainers fact-checked.`,
    items: [...(week?.items ?? []), ...extra].sort((a, b) => a.publishAt.localeCompare(b.publishAt)),
  };
}
