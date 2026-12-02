/**
 * Toni's planner, with the model stubbed: valid JSON passes, broken JSON and
 * rule breaks get one corrective retry, and the offline mock is refused.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const complete = vi.fn();
vi.mock("../../core/claude.js", () => ({ complete }));
const { planLesson, TONI_MODEL } = await import("../../core/toni/plan.js");
const { acceptTitle, gradeTitle } = await import("../../core/toni/titles.js");

const GOOD = {
  kind: "groups", name: "Sipho", place: "at the spaza shop", item: "sweet", container: "box",
  groups: 3, per: 5, title: "How many sweets in 3 boxes? 🍬 | Maths for Kids",
  description: "Sipho has three boxes of sweets. Learn something new every day with Zuri the chameleon.", tags: ["maths for kids"],
};
const live = (text: string) => ({ text, mode: "live", model: TONI_MODEL });

describe("toni planner", () => {
  beforeEach(() => complete.mockReset());

  it("plans on Haiku and accepts JSON inside a code fence", async () => {
    complete.mockResolvedValueOnce(live("```json\n" + JSON.stringify(GOOD) + "\n```"));
    expect(await planLesson("sweets in boxes")).toEqual(GOOD);
    expect(complete.mock.calls[0]![0]).toMatchObject({ model: "claude-haiku-5-5" });
  });

  it("retries once, naming the broken rule", async () => {
    complete.mockResolvedValueOnce(live(JSON.stringify({ ...GOOD, groups: 9 }))).mockResolvedValueOnce(live(JSON.stringify(GOOD)));
    expect(await planLesson("sweets")).toEqual(GOOD);
    expect(complete.mock.calls[1]![0].prompt).toMatch(/groups/);
  });

  it("sends the previous plan with a revision, not a whole conversation", async () => {
    complete.mockResolvedValueOnce(live(JSON.stringify({ ...GOOD, per: 4 })));
    await planLesson("make it four each", GOOD as never);
    expect(complete.mock.calls[0]![0].prompt).toContain('"name":"Sipho"');
  });

  it("refuses to plan on the offline mock", async () => {
    complete.mockResolvedValueOnce({ text: "[mock]", mode: "mock", model: "x" });
    await expect(planLesson("x")).rejects.toThrow(/not reachable/);
  });

  it("gives up after two bad replies", async () => {
    complete.mockResolvedValue(live("no json here"));
    await expect(planLesson("x")).rejects.toThrow(/could not make a plan/);
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it("says what the last reply was when it gives up, so a usage limit is not mistaken for a bad plan", async () => {
    complete.mockResolvedValue(live("Claude usage limit reached.\nYour limit will reset at 5pm."));
    await expect(planLesson("x")).rejects.toThrow(/last reply: "Claude usage limit reached\. Your limit will reset at 5pm\."/);
  });

  it("asks for a hook that grabs a child in the first three words, never a plain hello", async () => {
    complete.mockResolvedValueOnce(live(JSON.stringify(GOOD)));
    await planLesson("sweets");
    const { system } = complete.mock.calls[0]![0] as { system: string };
    expect(system).toMatch(/first three words/i);
    expect(system).toMatch(/never "Hello/);
  });
});

describe("title grader", () => {
  beforeEach(() => complete.mockReset());

  it("offers a rewrite only when the title scores under 7 and the rewrite keeps the channel's rules", async () => {
    complete.mockResolvedValueOnce(live(JSON.stringify({ score: 5, title: "Can You Count 15 Sweets? 🍬 | Maths for Kids" })));
    expect(await gradeTitle(GOOD as never)).toBe("Can You Count 15 Sweets? 🍬 | Maths for Kids");
    complete.mockResolvedValueOnce(live(JSON.stringify({ score: 8, title: "Something else 🍬 | Maths for Kids" })));
    expect(await gradeTitle(GOOD as never)).toBeNull();
  });

  it("refuses a rewrite that drops the ending, runs long, shouts or has no emoji", () => {
    const old = GOOD.title;
    expect(acceptTitle(old, "Can You Count 15 Sweets? 🍬")).toBe(false);
    expect(acceptTitle(old, `${"Very ".repeat(14)}long 🍬 | Maths for Kids`)).toBe(false);
    expect(acceptTitle(old, "SHOCKING sweets you won't believe! 🍬 | Maths for Kids")).toBe(false);
    expect(acceptTitle(old, "Can You Count 15 Sweets? | Maths for Kids")).toBe(false);
    expect(acceptTitle(old, "Can You Count 15 Sweets? 🍬 | Maths for Kids")).toBe(true);
  });

  it("keeps the title when the grader's reply cannot be read", async () => {
    complete.mockResolvedValueOnce(live("not json"));
    expect(await gradeTitle(GOOD as never)).toBeNull();
  });
});
