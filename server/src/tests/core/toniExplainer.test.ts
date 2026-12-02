/**
 * Toni's explainer lesson: the model's plan is held to short lines and
 * emoji-only pictures, and turned into a Short with a fixed shape.
 */
import { describe, it, expect } from "vitest";
import { buildShort, LessonPlanSchema } from "../../core/toni/lesson.js";
import { spokenSeconds } from "../../core/toni/explainer.js";

const step = (say: string, emoji: string, caption: string) => ({ say, emoji, caption });
const PLAN = {
  kind: "explainer" as const,
  question: "Why is the sky blue?",
  emoji: "☀️",
  hook: "Look up! Why is the sky blue and not green, or spotty?",
  steps: [
    step("Sunlight looks white, but it is all the colours mixed together.", "☀️🌈", "Sunlight has every colour"),
    step("The air is full of tiny bits, far too small to see.", "💨", "Air has tiny bits"),
    step("Blue light bounces off them the most, all over the sky.", "🔵", "Blue bounces the most"),
  ],
  wow: step("At sunset the light goes a long way through the air, so we see orange and red.", "🌅", "Sunsets are orange"),
  recap: "The air bounces blue sunlight all over the sky, so the sky looks blue.",
  title: "Why is the sky blue? ☀️ | Science for Kids",
  description: "Zuri explains why the sky is blue. Learn something new every day with Zuri the chameleon.",
  tags: ["science for kids"],
};

describe("toni explainer lesson", () => {
  it("turns a plan into a science Short: question, steps, wow, recap, home, end", () => {
    const s = buildShort(PLAN, "d2026-10-31-why-sky-blue");
    expect(s).toMatchObject({ subject: "science", madeForKids: true, title: PLAN.title });
    expect(s.segments.map((x) => x.frames[0]!.scene)).toEqual(["ask", "explain", "explain", "explain", "wow", "recap", "share", "end"]);
    expect(s.segments[2]!.frames[0]).toMatchObject({ step: 2, of: 3, caption: "Air has tiny bits" });
    expect(s.segments[5]!.say).toBe(`So... ${PLAN.recap}`);
  });

  it("drops the 'explain it at home' line from a brief explainer, so it stays under 30 seconds", () => {
    const s = buildShort({ ...PLAN, brief: true }, "d2026-10-31-why-sky-blue");
    expect(s.segments.map((x) => x.frames[0]!.scene)).toEqual(["ask", "explain", "explain", "explain", "wow", "recap", "end"]);
  });

  it("estimates how long a plan takes to say, at the channel's slow pace", () => {
    const long = spokenSeconds(PLAN);
    expect(spokenSeconds({ ...PLAN, brief: true })).toBeLessThan(long);
    expect(long).toBeGreaterThan(20);
    expect(long).toBeLessThan(90);
  });

  it("holds the model to what the scenes can show", () => {
    expect(LessonPlanSchema.safeParse(PLAN).success).toBe(true);
    expect(LessonPlanSchema.safeParse({ ...PLAN, emoji: "sun" }).success).toBe(false);
    expect(LessonPlanSchema.safeParse({ ...PLAN, steps: PLAN.steps.slice(0, 2) }).success).toBe(false);
    expect(LessonPlanSchema.safeParse({ ...PLAN, question: "x".repeat(60) }).success).toBe(false);
    expect(LessonPlanSchema.safeParse({ ...PLAN, hook: "a <script> b" }).success).toBe(false);
  });
});
