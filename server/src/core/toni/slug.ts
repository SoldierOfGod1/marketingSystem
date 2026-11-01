/** A video's file name, from its plan and the day it goes out. */
import type { LessonPlan } from "./lesson.js";
import type { LongPlan } from "./longform.js";

/** "Why is the sky blue?" → "sky-blue": a few plain words for the file name. */
function topicWords(question: string): string {
  const skip = new Set(["why", "how", "what", "do", "does", "is", "are", "the", "a", "an", "we", "our", "can", "it"]);
  const words = question.toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter((w) => w && !skip.has(w));
  return words.slice(0, 4).join("-") || "explainer";
}

/** d2026-10-29-apple-4x3, d2026-10-30-letter-b, d2026-10-31-why-sky-blue or d2026-11-04-big-questions. */
export function baseSlug(plan: LessonPlan | LongPlan, date: string): string {
  if (plan.kind === "long") return `d${date}-big-questions`;
  if (plan.kind === "phonics") return `d${date}-letter-${plan.letter}`;
  if (plan.kind === "explainer") return `d${date}-why-${topicWords(plan.question)}`;
  return `d${date}-${plan.container === "hen" ? "legs" : plan.item}-${plan.groups}x${plan.container === "hen" ? 2 : plan.per}`;
}
