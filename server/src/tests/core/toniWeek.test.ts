import { describe, expect, it } from "vitest";
import type { LessonPlan } from "../../core/toni/lesson.js";
import { buildExplainer, ExplainerPlanSchema, type ExplainerPlan } from "../../core/toni/explainer.js";
import { LongPlanSchema } from "../../core/toni/longform.js";
import {
  composeLong, historyFrom, ideaFor, missingSlots, nextLetter, planWeek, slotsFor, targetMonday, type WeekPlan,
} from "../../core/toni/week.js";

const step = (n: number) => ({ say: `Step number ${n} of the answer.`, emoji: "🔵", caption: `Step ${n}` });
const EXPLAINER: ExplainerPlan = {
  kind: "explainer", question: "Why do cats purr?", emoji: "🐱", hook: "Purr purr! Why do cats do that?",
  steps: [step(1), step(2), step(3)], wow: step(4), recap: "Cats purr when they feel calm.",
  title: "Why Do Cats Purr? 🐱 | Science for Kids", description: "A friendly answer for parents and teachers.",
  tags: ["cats", "science for kids"],
};
const PHONICS: LessonPlan = { kind: "phonics", letter: "c", title: "Letter C Sound | Phonics for Kids", description: "A friendly phonics Short.", tags: ["phonics"] };
const GROUPS: LessonPlan = {
  kind: "groups", name: "Sipho", place: "at the shop", item: "apple", container: "box", groups: 3, per: 4,
  title: "3 Boxes of 4 Apples | Maths for Kids", description: "A friendly maths Short.", tags: ["maths"],
};

describe("which week to fill", () => {
  it("fills next week from a Saturday or Sunday (SAST)", () => {
    expect(targetMonday(new Date("2026-11-07T08:00:00Z"), false)).toBe("2026-11-09");
    expect(targetMonday(new Date("2026-11-08T08:00:00Z"), true)).toBe("2026-11-09");
  });

  it("rescues the current week when the weekend run was missed", () => {
    expect(targetMonday(new Date("2026-11-09T06:00:00Z"), false)).toBe("2026-11-09");
  });

  it("moves on when the current week is already planned", () => {
    expect(targetMonday(new Date("2026-11-09T06:00:00Z"), true)).toBe("2026-11-16");
  });

  it("counts a Sunday night in Johannesburg as Monday", () => {
    expect(targetMonday(new Date("2026-11-08T22:30:00Z"), false)).toBe("2026-11-09");
  });
});

describe("the weekly slots", () => {
  it("is Shorts Monday, Tuesday, Thursday, Friday and the long video Wednesday, at 15:30 SAST", () => {
    expect(slotsFor("2026-11-09").map((s) => [s.date, s.kind, s.publishAt])).toEqual([
      ["2026-11-09", "explainer", "2026-11-09T13:30:00.000Z"],
      ["2026-11-10", "groups", "2026-11-10T13:30:00.000Z"],
      ["2026-11-11", "long", "2026-11-11T13:30:00.000Z"],
      ["2026-11-12", "phonics", "2026-11-12T13:30:00.000Z"],
      ["2026-11-13", "explainer", "2026-11-13T13:30:00.000Z"],
    ]);
  });

  it("leaves out days already planned and days too close to schedule", () => {
    const week: WeekPlan = { about: "", items: [{ slug: "d2026-11-10-apple-3x4", publishAt: "2026-11-10T13:30:00.000Z", plan: GROUPS }] };
    const left = missingSlots("2026-11-09", week, new Date("2026-11-09T13:20:00Z"));
    expect(left.map((s) => s.date)).toEqual(["2026-11-11", "2026-11-12", "2026-11-13"]);
  });
});

describe("what has been done before", () => {
  const history = historyFrom([{ about: "", items: [
    { slug: "a", publishAt: "2026-11-02T13:30:00.000Z", plan: EXPLAINER },
    { slug: "b", publishAt: "2026-11-05T13:30:00.000Z", plan: { kind: "phonics", letter: "b", title: "Letter B Sound | Phonics", description: "A friendly phonics Short.", tags: [] } },
    { slug: "c", publishAt: "2026-11-03T13:30:00.000Z", plan: GROUPS },
  ] }]);

  it("remembers the questions, the letters and the sums", () => {
    expect(history).toMatchObject({ questions: ["Why do cats purr?"], lastLetter: "b", sums: ["3x4"], weeks: 1 });
  });

  it("counts through the alphabet, and starts again after z", () => {
    expect(nextLetter("b")).toBe("c");
    expect(nextLetter("z")).toBe("a");
    expect(nextLetter(undefined)).toBe("a");
  });

  it("tells Toni which topics are taken and asks for pictures that show the idea", () => {
    const idea = ideaFor("explainer", history, "Space");
    expect(idea).toContain("Why do cats purr?");
    expect(idea).toContain("Space");
    expect(idea).toMatch(/pictures/);
    expect(ideaFor("phonics", history, "Space")).toContain('letter "c"');
    expect(ideaFor("groups", history, "Space")).toContain("3x4");
  });
});

describe("the long video", () => {
  const questions = [1, 2, 3, 4].map((n) => ({ ...EXPLAINER, question: `Why do cats purr number ${n}?`, tags: ["cats", `tag ${n}`] }));

  it("makes a plan the long-video rules accept, under YouTube's title limit", () => {
    const plan = composeLong(questions, "Our Bodies");
    expect(LongPlanSchema.safeParse(plan).success).toBe(true);
    expect(plan.heading).toBe("4 Big Questions About Our Bodies!");
    expect(plan.title.length).toBeLessThanOrEqual(100);
    expect(plan.title.endsWith("| Science for Kids")).toBe(true);
    expect(new Set(plan.tags).size).toBe(plan.tags.length);
  });
});

describe("planning a week", () => {
  const SLOTS = slotsFor("2026-11-09");
  const answer = (idea: string) => (idea.startsWith("Phonics") ? PHONICS : idea.startsWith("Maths") ? GROUPS : EXPLAINER);

  it("plans every slot, four questions for the long video, each with its own slug", async () => {
    const { items, failed } = await planWeek(SLOTS, historyFrom([]), {
      plan: async (idea) => answer(idea), check: async () => [],
    });
    expect(failed).toEqual([]);
    expect(items.map((i) => i.plan.kind)).toEqual(["explainer", "groups", "long", "phonics", "explainer"]);
    const long = items[2]!.plan;
    expect(long.kind === "long" && long.questions.length).toBe(4);
    expect(items[2]!.slug).toBe("d2026-11-11-big-questions");
    expect(items[1]!.slug).toBe("d2026-11-10-apple-3x4");
  });

  it("sends a failed fact check back once, and accepts the correction", async () => {
    let checks = 0;
    const revised: string[] = [];
    const { items, failed } = await planWeek(SLOTS.slice(0, 1), historyFrom([]), {
      plan: async (idea, previous) => { if (previous) revised.push(idea); return EXPLAINER; },
      check: async () => (++checks === 1 ? ["Cats do not purr only when happy."] : []),
    });
    expect(failed).toEqual([]);
    expect(items).toHaveLength(1);
    expect(revised[0]).toContain("Cats do not purr only when happy.");
  });

  it("never schedules a video whose facts still fail, and carries on with the rest", async () => {
    const { items, failed } = await planWeek(SLOTS.slice(0, 2), historyFrom([]), {
      plan: async (idea) => answer(idea), check: async () => ["The sky is not green."],
    });
    expect(items.map((i) => i.plan.kind)).toEqual(["groups"]);
    expect(failed).toEqual([expect.objectContaining({ date: "2026-11-09", reason: expect.stringContaining("The sky is not green.") })]);
  });

  it("rejects a plan of the wrong kind rather than scheduling it", async () => {
    const { items, failed } = await planWeek(SLOTS.slice(3, 4), historyFrom([]), {
      plan: async () => EXPLAINER, check: async () => [],
    });
    expect(items).toEqual([]);
    expect(failed).toHaveLength(1);
  });
});

describe("more pictures in a step", () => {
  const plan: ExplainerPlan = {
    ...EXPLAINER,
    steps: [{ ...step(1), more: [{ emoji: "🌈", caption: "All the colours" }, { emoji: "🖍️", caption: "Like crayons" }] }, step(2), step(3)],
    wow: { ...step(4), more: [{ emoji: "💜", caption: "Violet too" }] },
  };

  it("accepts up to two extra pictures, and no more", () => {
    expect(ExplainerPlanSchema.safeParse(plan).success).toBe(true);
    const crowded = { ...step(1), more: [1, 2, 3].map(() => ({ emoji: "🌈", caption: "Too many" })) };
    expect(ExplainerPlanSchema.safeParse({ ...plan, steps: [crowded, step(2), step(3)] }).success).toBe(false);
  });

  it("shows each picture in turn during the same spoken line", () => {
    const script = buildExplainer(plan, "d2026-11-09-why-test");
    const first = script.segments[1]!;
    expect(first.frames.map((f) => f.emoji)).toEqual(["🔵", "🌈", "🖍️"]);
    expect(first.frames.map((f) => f.caption)).toEqual(["Step 1", "All the colours", "Like crayons"]);
    expect(first.frames.every((f) => f.step === 1 && f.of === 3)).toBe(true);
    expect(script.segments[4]!.frames.map((f) => f.scene)).toEqual(["wow", "wow"]);
  });
});
