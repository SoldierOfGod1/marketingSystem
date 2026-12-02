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
  it("leans on what children rewatch: three counting or phonics Shorts, one explainer, the long video Wednesday, two clips at the weekend", () => {
    expect(slotsFor("2026-11-09").map((s) => [s.date, s.kind, s.publishAt])).toEqual([
      ["2026-11-09", "phonics", "2026-11-09T13:30:00.000Z"],
      ["2026-11-10", "groups", "2026-11-10T13:30:00.000Z"],
      ["2026-11-11", "long", "2026-11-11T13:30:00.000Z"],
      ["2026-11-12", "explainer", "2026-11-12T13:30:00.000Z"],
      ["2026-11-13", "groups", "2026-11-13T13:30:00.000Z"],
      ["2026-11-14", "clip", "2026-11-14T07:00:00.000Z"],
      ["2026-11-15", "clip", "2026-11-15T07:00:00.000Z"],
    ]);
  });

  it("leaves out days already planned and days too close to schedule", () => {
    const week: WeekPlan = { about: "", items: [{ slug: "d2026-11-10-apple-3x4", publishAt: "2026-11-10T13:30:00.000Z", plan: GROUPS }] };
    const left = missingSlots("2026-11-09", week, new Date("2026-11-09T13:20:00Z"));
    expect(left.map((s) => s.date)).toEqual(["2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14", "2026-11-15"]);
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

  it("asks for something new to count, not the things counted lately", () => {
    expect(history.counted).toEqual(["apple"]);
    expect(ideaFor("groups", history, "Space")).toMatch(/not: apple/);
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

  const at = (date: string) => SLOTS.filter((s) => s.date === date);
  const EXPLAINER_DAY = "2026-11-12";
  const WORDY = { ...EXPLAINER, steps: [1, 2, 3, 4].map((k) => ({ ...step(k), say: "This line goes on and on with many many words so a child would lose interest fast." })) };

  it("plans every slot, four questions for the long video, each with its own slug", async () => {
    const { items, failed } = await planWeek(SLOTS, historyFrom([]), {
      plan: async (idea) => answer(idea), check: async () => [],
    });
    expect(failed).toEqual([]);
    expect(items.map((i) => i.plan.kind)).toEqual(["phonics", "groups", "long", "explainer", "groups", "explainer", "explainer"]);
    const long = items[2]!.plan;
    expect(long.kind === "long" && long.questions.length).toBe(4);
    expect(items[2]!.slug).toBe("d2026-11-11-big-questions");
    expect(items[1]!.slug).toBe("d2026-11-10-apple-3x4");
    expect(new Set(items.map((i) => i.slug)).size).toBe(items.length);
  });

  it("cuts the weekend Shorts from the long video, reusing its first two questions at no planning cost", async () => {
    const asked: string[] = [];
    const questions = [1, 2, 3, 4, 5].map((n) => ({ ...EXPLAINER, question: `Why do cats purr number ${n}?` }));
    let n = 0;
    const { items } = await planWeek(SLOTS, historyFrom([]), {
      plan: async (idea) => { asked.push(idea); return idea.startsWith("A science") ? questions[n++]! : answer(idea); },
      check: async () => [],
    });
    const long = items.find((i) => i.plan.kind === "long")!.plan;
    if (long.kind !== "long") throw new Error("no long plan");
    expect(items.slice(5).map((i) => i.plan)).toEqual([long.questions[0], long.questions[1]]);
    expect(asked).toHaveLength(1 + 2 + 4 + 1); // phonics, two counting, four long questions, one explainer
  });

  it("cuts the weekend Shorts from a long video planned in an earlier run", async () => {
    const long = composeLong([1, 2, 3, 4].map((n) => ({ ...EXPLAINER, question: `Old question ${n}?` })), "Space");
    const { items, failed } = await planWeek(at("2026-11-14"), historyFrom([]), {
      plan: async () => { throw new Error("should not plan"); }, check: async () => [],
    }, [{ slug: "d2026-11-11-big-questions", publishAt: "2026-11-11T13:30:00.000Z", plan: long }]);
    expect(failed).toEqual([]);
    expect(items[0]!.plan).toEqual(long.questions[0]);
    expect(items[0]!.slug).toBe("d2026-11-14-why-old-question");
  });

  it("reports a weekend clip with no long video to cut from", async () => {
    const { items, failed } = await planWeek(at("2026-11-15"), historyFrom([]), { plan: async (idea) => answer(idea), check: async () => [] });
    expect(items).toEqual([]);
    expect(failed).toEqual([expect.objectContaining({ date: "2026-11-15", reason: expect.stringContaining("no long video") })]);
  });

  it("keeps the weekday explainer brief: asked for under 30 seconds, sent back once when longer, and marked brief", async () => {
    const asks: string[] = [];
    const { items, failed } = await planWeek(at(EXPLAINER_DAY), historyFrom([]), {
      plan: async (idea, previous) => { asks.push(idea); return previous ? EXPLAINER : WORDY; }, check: async () => [],
    });
    expect(failed).toEqual([]);
    expect(asks[0]).toMatch(/under 30 seconds/);
    expect(asks[1]).toMatch(/30 seconds/);
    expect(items[0]!.plan).toMatchObject({ kind: "explainer", brief: true });
  });

  it("gives a long explainer two tries to get under 30 seconds", async () => {
    let calls = 0;
    const { items, failed } = await planWeek(at(EXPLAINER_DAY), historyFrom([]), {
      plan: async () => (++calls <= 2 ? WORDY : EXPLAINER), check: async () => [],
    });
    expect(failed).toEqual([]);
    expect(items[0]!.plan).toMatchObject({ brief: true });
    expect(calls).toBe(3);
  });

  it("keeps the long video when one question fails its fact check, by asking for another", async () => {
    let n = 0;
    const { items, failed } = await planWeek(at("2026-11-11"), historyFrom([]), {
      plan: async (idea, previous) => (previous ? previous : { ...EXPLAINER, question: `Question number ${++n}?` }),
      check: async (plan) => (plan.question === "Question number 2?" ? ["Not true."] : []),
    });
    expect(failed).toEqual([]);
    const long = items[0]!.plan;
    expect(long.kind === "long" && long.questions.map((q) => q.question)).toEqual(["Question number 1?", "Question number 3?", "Question number 4?", "Question number 5?"]);
  });

  it("drops a weekday explainer that is still too long", async () => {
    const { items, failed } = await planWeek(at(EXPLAINER_DAY), historyFrom([]), { plan: async () => WORDY, check: async () => [] });
    expect(items).toEqual([]);
    expect(failed[0]!.reason).toMatch(/too long/);
  });

  it("swaps in a stronger title when the grader offers one, and keeps the title when it does not", async () => {
    const graded: string[] = [];
    const { items } = await planWeek(at("2026-11-09").concat(at("2026-11-10")), historyFrom([]), {
      plan: async (idea) => answer(idea), check: async () => [],
      grade: async (plan) => { graded.push(plan.title); return plan.kind === "groups" ? "Can You Count 12 Apples? 🍎 | Maths for Kids" : null; },
    });
    expect(graded).toHaveLength(2);
    expect(items[0]!.plan.title).toBe(PHONICS.title);
    expect(items[1]!.plan.title).toBe("Can You Count 12 Apples? 🍎 | Maths for Kids");
  });

  it("keeps the plan when the grader fails", async () => {
    const { items, failed } = await planWeek(at("2026-11-10"), historyFrom([]), {
      plan: async (idea) => answer(idea), check: async () => [], grade: async () => { throw new Error("grader down"); },
    });
    expect(failed).toEqual([]);
    expect(items[0]!.plan.title).toBe(GROUPS.title);
  });

  it("sends a failed fact check back once, and accepts the correction", async () => {
    let checks = 0;
    const revised: string[] = [];
    const { items, failed } = await planWeek(at(EXPLAINER_DAY), historyFrom([]), {
      plan: async (idea, previous) => { if (previous) revised.push(idea); return EXPLAINER; },
      check: async () => (++checks === 1 ? ["Cats do not purr only when happy."] : []),
    });
    expect(failed).toEqual([]);
    expect(items).toHaveLength(1);
    expect(revised[0]).toContain("Cats do not purr only when happy.");
  });

  it("never schedules a video whose facts still fail, and carries on with the rest", async () => {
    const { items, failed } = await planWeek(at("2026-11-10").concat(at(EXPLAINER_DAY)), historyFrom([]), {
      plan: async (idea) => answer(idea), check: async () => ["The sky is not green."],
    });
    expect(items.map((i) => i.plan.kind)).toEqual(["groups"]);
    expect(failed).toEqual([expect.objectContaining({ date: EXPLAINER_DAY, reason: expect.stringContaining("The sky is not green.") })]);
  });

  it("rejects a plan of the wrong kind rather than scheduling it", async () => {
    const { items, failed } = await planWeek(at("2026-11-09"), historyFrom([]), {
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
