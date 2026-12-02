/**
 * Toni's explainer lesson: a question children really ask ("Why is the sky
 * blue?"), answered in three or four small steps with a joke or two, a "wow"
 * fact, and a one-line recap.
 *
 * Unlike the maths and phonics lessons, the facts here are the model's: there
 * is nothing to compute. So the plan is kept small and strict: short lines,
 * up to three pictures (emoji) a step. A chat plan is heard by the owner in
 * the preview; a weekly plan passes a fact check instead (see week.ts).
 */
import { z } from "zod";
import type { Frame, ShortScript } from "./lesson.js";

const NO_ANGLES = (s: string): boolean => !/[<>]/.test(s);
/** One to three emoji and nothing else: the picture drawn for a step. */
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|️|‍){1,12}$/u;

const line = (max: number) => z.string().trim().min(3).max(max).refine(NO_ANGLES, "no < or >");
const picture = z.string().trim().regex(EMOJI, "emoji only");

const Beat = z.object({
  /** The picture on screen. */
  emoji: picture,
  /** A few words on screen, under the picture. */
  caption: line(32),
});

const Step = Beat.extend({
  /** What Zuri says: one or two short sentences. */
  say: line(170),
  /** Further pictures for the same line, shown in turn, so one screen never sits for ten seconds. */
  more: z.array(Beat).max(2).optional(),
});
type Step = z.infer<typeof Step>;

/** The step's pictures in order; `base` is what every one of its frames shares. */
export const beats = (step: Step, base: Record<string, unknown> & { scene: string }): Frame[] =>
  [step, ...(step.more ?? [])].map(({ emoji, caption }) => ({ ...base, emoji, caption }));

export const ExplainerPlanSchema = z.object({
  kind: z.literal("explainer"),
  /** On screen at the start, and the question the Short answers. */
  question: line(48),
  emoji: picture,
  /** Zuri's opening line: the question, asked in a fun way. */
  hook: line(170),
  steps: z.array(Step).min(3).max(4),
  wow: Step,
  /** The answer in one sentence, said and shown at the end. */
  recap: line(130),
  title: z.string().min(10).max(100).refine(NO_ANGLES),
  description: z.string().min(10).max(1500).refine(NO_ANGLES),
  tags: z.array(z.string().min(2).max(30)).max(10),
  /** Set by code, never by the model: a weekday Short kept under 30 seconds, so it skips the "explain it at home" line. */
  brief: z.boolean().optional(),
});
export type ExplainerPlan = z.infer<typeof ExplainerPlanSchema>;

const SHARE_LINE = "Now you can explain it to someone at home!";
const END_LINE = "Learn something new tomorrow!";
/** Words a second at the channel's slowed pace (about 115 a minute; see make.mjs PACE). */
const WORDS_PER_SECOND = 115 / 60;
/** The pause between lines and the held end card, roughly. */
const GAP_S = 0.3, END_HOLD_S = 1.5;

const words = (text: string): number => text.split(/\s+/).filter(Boolean).length;

/** About how long the Short runs, from its words: used to keep weekday explainers under 30 seconds. */
export function spokenSeconds(plan: ExplainerPlan): number {
  const said = [plan.hook, ...plan.steps.map((s) => s.say), plan.wow.say, `So... ${plan.recap}`, ...(plan.brief ? [] : [SHARE_LINE]), END_LINE];
  return said.reduce((n, line) => n + words(line), 0) / WORDS_PER_SECOND + said.length * GAP_S + END_HOLD_S;
}

export function buildExplainer(plan: ExplainerPlan, slug: string): ShortScript {
  const total = plan.steps.length;
  return {
    slug,
    subject: "science",
    title: plan.title,
    description: plan.description,
    tags: plan.tags,
    madeForKids: true,
    segments: [
      { say: plan.hook, frames: [{ scene: "ask", question: plan.question, emoji: plan.emoji }] },
      ...plan.steps.map((s, i) => ({
        say: s.say,
        frames: beats(s, { scene: "explain", step: i + 1, of: total }),
      })),
      { say: plan.wow.say, frames: beats(plan.wow, { scene: "wow" }) },
      { say: `So... ${plan.recap}`, frames: [{ scene: "recap", question: plan.question, answer: plan.recap }] },
      ...(plan.brief ? [] : [{ say: SHARE_LINE, frames: [{ scene: "share", emoji: plan.emoji }] }]),
      { say: END_LINE, frames: [{ scene: "end" }], hold: END_HOLD_S },
    ],
  };
}
