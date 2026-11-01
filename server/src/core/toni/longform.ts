/**
 * Toni's long video: three to five explainers in a row, 16:9, as one
 * "big questions" episode of four or five minutes.
 *
 * Each question is an ordinary explainer plan (explainer.ts), so the same
 * checks apply to every line. Each question becomes a YouTube chapter and is
 * recorded in its own voice request: one request for five minutes of speech
 * would be cut at the wrong pauses far more often than one per minute.
 */
import { z } from "zod";
import { beats, ExplainerPlanSchema } from "./explainer.js";
import { numberWord, type Segment, type ShortScript } from "./lesson.js";

const NO_ANGLES = (s: string): boolean => !/[<>]/.test(s);

export const LongPlanSchema = z.object({
  kind: z.literal("long"),
  /** On the title screen. */
  heading: z.string().trim().min(3).max(40).refine(NO_ANGLES),
  questions: z.array(ExplainerPlanSchema).min(3).max(5),
  title: z.string().min(10).max(100).refine(NO_ANGLES),
  description: z.string().min(10).max(1500).refine(NO_ANGLES),
  tags: z.array(z.string().min(2).max(30)).max(15),
});
export type LongPlan = z.infer<typeof LongPlanSchema>;

export function buildLong(plan: LongPlan, slug: string): ShortScript {
  const n = plan.questions.length;
  const chapters = plan.questions.map((q, c): Segment[] => {
    const part = c + 1;
    const total = q.steps.length;
    return [
      {
        say: `${c === 0 ? "Question number one!" : c === n - 1 ? "And the last question!" : `Question number ${numberWord(c + 1)}!`} ${q.hook}`,
        part, chapter: q.question,
        frames: [{ scene: "ask", question: q.question, emoji: q.emoji, number: c + 1, of: n }],
      },
      ...q.steps.map((s, i): Segment => ({
        say: s.say, part,
        frames: beats(s, { scene: "explain", step: i + 1, of: total }),
      })),
      { say: q.wow.say, part, frames: beats(q.wow, { scene: "wow" }) },
      { say: `So... ${q.recap}`, part, frames: [{ scene: "recap", question: q.question, answer: q.recap }] },
    ];
  });

  return {
    slug,
    subject: "science",
    format: "wide",
    title: plan.title,
    description: plan.description,
    tags: plan.tags,
    madeForKids: true,
    segments: [
      {
        say: `Hi friends, it's Zuri! Today we're answering ${numberWord(n)} big questions that curious kids ask. Ready? Let's go!`,
        part: 1,
        frames: [{ scene: "title", heading: plan.heading, emojis: plan.questions.map((q) => q.emoji) }],
      },
      ...chapters.flat(),
      {
        say: `Wow, ${numberWord(n)} big questions! Which one was your favourite? Now you can explain them to someone at home!`,
        part: n, chapter: "Your turn!",
        frames: [{ scene: "share", emojis: plan.questions.map((q) => q.emoji) }],
      },
      { say: "Learn something new tomorrow!", part: n, frames: [{ scene: "end" }], hold: 2 },
    ],
  };
}
