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
import type { ExplainerPlan } from "./explainer.js";
import type { LessonPlan } from "./lesson.js";
import type { LongPlan } from "./longform.js";
import { baseSlug } from "./slug.js";

export type SlotKind = "explainer" | "groups" | "long" | "phonics";
export interface Slot { date: string; kind: SlotKind; publishAt: string }
export type WeekItem = { slug: string; publishAt: string; plan: LessonPlan | LongPlan };
export interface WeekPlan { about: string; items: WeekItem[] }
export interface History { questions: string[]; lastLetter?: string; sums: string[]; weeks: number }
export interface WeekDeps {
  plan: (idea: string, previous?: LessonPlan) => Promise<LessonPlan>;
  check: (plan: ExplainerPlan) => Promise<string[]>;
}

const SAST_OFFSET_MS = 2 * 3600_000; // South Africa has no daylight saving.
const DAY_MS = 86_400_000;
const PUBLISH_UTC = "T13:30:00.000Z"; // 15:30 SAST
const MIN_LEAD_MS = 15 * 60_000;
const LONG_QUESTIONS = 4;
const DAYS: Array<[number, SlotKind]> = [[0, "explainer"], [1, "groups"], [2, "long"], [3, "phonics"], [4, "explainer"]];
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
  return DAYS.map(([offset, kind]) => {
    const date = iso(midnight(monday) + offset * DAY_MS);
    return { date, kind, publishAt: new Date(`${date}${PUBLISH_UTC}`).toISOString() };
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
    weeks: weeks.length,
  };
}

/** The next letter Toni has words for, wrapping after the last. */
export function nextLetter(last: string | undefined): string {
  const letters = Object.keys(LETTERS).sort();
  const at = last ? letters.indexOf(last) : -1;
  return letters[(at + 1) % letters.length]!;
}

export function ideaFor(kind: Exclude<SlotKind, "long">, history: History, theme: string): string {
  if (kind === "phonics") return `Phonics Short for the letter "${nextLetter(history.lastLetter)}".`;
  if (kind === "groups") return `Maths "groups of" Short with a new story. Avoid these sums: ${history.sums.join(", ") || "none yet"}.`;
  return `A science explainer: a real question curious children ask about ${theme}. `
    + `It must not repeat or nearly repeat any of these: ${history.questions.join(" | ") || "none yet"}. `
    + "Give every step and the wow fact 2 or 3 pictures that show what is being said.";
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

/** A checked explainer, sent back once with what the checker found. Throws if it still fails. */
async function checkedExplainer(idea: string, deps: WeekDeps): Promise<ExplainerPlan> {
  const first = await expectKind(idea, "explainer", deps);
  const problems = await deps.check(first);
  if (!problems.length) return first;
  const revised = await deps.plan(`Correct these fact-check problems and change nothing else: ${problems.join(" ")}`, first);
  if (revised.kind !== "explainer") throw new Error("the corrected plan changed kind");
  const left = await deps.check(revised);
  if (left.length) throw new Error(`fact check failed: ${left.join(" ")}`);
  return revised;
}

async function expectKind<K extends LessonPlan["kind"]>(idea: string, kind: K, deps: WeekDeps): Promise<Extract<LessonPlan, { kind: K }>> {
  const plan = await deps.plan(idea);
  if (plan.kind !== kind) throw new Error(`asked for ${kind}, got ${plan.kind}`);
  return plan as Extract<LessonPlan, { kind: K }>;
}

async function planSlot(slot: Slot, history: History, theme: string, deps: WeekDeps): Promise<LessonPlan | LongPlan> {
  if (slot.kind === "explainer") return checkedExplainer(ideaFor("explainer", history, theme), deps);
  if (slot.kind !== "long") return expectKind(ideaFor(slot.kind, history, theme), slot.kind, deps);
  const questions: ExplainerPlan[] = [];
  for (let n = 0; n < LONG_QUESTIONS; n++) {
    const asked = { ...history, questions: [...history.questions, ...questions.map((q) => q.question)] };
    questions.push(await checkedExplainer(ideaFor("explainer", asked, theme), deps));
  }
  return composeLong(questions, theme);
}

/** The history with one more plan in it, so a week does not repeat itself. */
function remember(history: History, plan: LessonPlan | LongPlan): History {
  const added = historyFrom([{ about: "", items: [{ slug: "", publishAt: "", plan }] }]);
  return {
    ...history,
    ...(added.lastLetter ? { lastLetter: added.lastLetter } : {}),
    questions: [...history.questions, ...added.questions],
    sums: [...history.sums, ...added.sums],
  };
}

/** Plans the slots in turn. A slot that fails is reported, not fatal; the rest of the week still goes out. */
export async function planWeek(
  slots: Slot[], history: History, deps: WeekDeps,
): Promise<{ items: WeekItem[]; failed: Array<{ date: string; reason: string }> }> {
  const items: WeekItem[] = [];
  const failed: Array<{ date: string; reason: string }> = [];
  let known = history;
  for (const [i, slot] of slots.entries()) {
    const theme = THEMES[(history.weeks * DAYS.length + i) % THEMES.length]!;
    try {
      const plan = await planSlot(slot, known, theme, deps);
      items.push({ slug: baseSlug(plan, slot.date), publishAt: slot.publishAt, plan });
      known = remember(known, plan);
    } catch (err) {
      failed.push({ date: slot.date, reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return { items, failed };
}

/** The week's file, with `extra` added and kept in date order. */
export function weekFor(monday: string, week: WeekPlan | null, extra: WeekItem[]): WeekPlan {
  return {
    about: `Week of ${monday}: Shorts Mon, Tue, Thu, Fri; a long video Wed. Live at 15:30 SAST. Planned by Toni; explainers fact-checked.`,
    items: [...(week?.items ?? []), ...extra].sort((a, b) => a.publishAt.localeCompare(b.publishAt)),
  };
}
