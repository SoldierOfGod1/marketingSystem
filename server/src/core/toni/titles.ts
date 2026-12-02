/**
 * Toni's title grader: one cheap pass on Haiku before a Short is scheduled.
 *
 * Adapted from ContentSkills' post-grader, where the hook carries half the
 * score. Here the "hook" is the title a parent and child see in the feed, so
 * it is graded on what makes them tap — a concrete number, animal or surprise
 * in plain words — and held to the channel's rules in code, not trusted to
 * the model: the same " | … for Kids" ending, one emoji or more, under 70
 * characters, and nothing that shouts or promises what the video does not do.
 * A weak score swaps the title; anything unreadable keeps the old one.
 */
import { z } from "zod";
import { complete } from "../claude.js";
import type { LessonPlan } from "./lesson.js";
import { TONI_MODEL } from "./plan.js";

/** Under this, a rewrite is used. Most titles land at 5–7, as most hooks do. */
export const PASS_SCORE = 7;
const TITLE_MAX = 70;
const EMOJI = /\p{Extended_Pictographic}/u;
const CLICKBAIT = /\b(shocking|unbelievable|you won'?t believe|insane|crazy|scary|gone wrong|must see)\b/i;

const SYSTEM = `You grade YouTube titles for Curiosity Chronicles, a channel for children aged 4 to 9 with Zuri the chameleon. A parent and child scroll past the title in the feed.
Score it 1-10. Half the score is the first three words: do they make a child curious right away (a number, an animal, a surprise, a challenge like "Can you…")? The rest: concrete over vague, plain words a 6-year-old knows, and true to the video.
Then write the strongest title you can for the same video: same topic, same facts, under 70 characters, at least one emoji, and the exact same ending after " | ". Kind and honest: no fear, no ALL CAPS, no "you won't believe".
Reply with ONE JSON object and nothing else: {"score":number,"title":string}.`;

const Grade = z.object({ score: z.number().min(0).max(10), title: z.string() });

/** The part after the last " | ": "Maths for Kids". */
const ending = (title: string): string => title.slice(title.lastIndexOf(" | ") + 3);

/** Whether a proposed title keeps every rule the old one was held to. */
export function acceptTitle(old: string, proposed: string): boolean {
  const t = proposed.trim();
  if (!t.includes(" | ") || ending(t) !== ending(old)) return false;
  if (t.length > TITLE_MAX || /[<>]/.test(t) || !EMOJI.test(t) || CLICKBAIT.test(t)) return false;
  const letters = t.replace(/[^A-Za-z]/g, "");
  const capitals = letters.replace(/[^A-Z]/g, "").length;
  // Title Case is fine; a run of shouting is not.
  return !/\b[A-Z]{4,}\b/.test(t.replace(/\bSAST\b/g, "")) && capitals <= letters.length * 0.6;
}

/** A stronger title, or null to keep the one the plan has. Never throws on a bad reply. */
export async function gradeTitle(plan: LessonPlan): Promise<string | null> {
  const result = await complete({
    system: SYSTEM,
    prompt: `Title: ${plan.title}\nWhat the video is: ${JSON.stringify({ ...plan, description: undefined, tags: undefined })}`,
    model: TONI_MODEL,
    maxTokens: 200,
  });
  if (result.mode === "mock") return null;
  try {
    const start = result.text.indexOf("{"), end = result.text.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    const grade = Grade.safeParse(JSON.parse(result.text.slice(start, end + 1)));
    if (!grade.success || grade.data.score >= PASS_SCORE) return null;
    const proposed = grade.data.title.trim();
    return proposed !== plan.title && acceptTitle(plan.title, proposed) ? proposed : null;
  } catch {
    return null;
  }
}
