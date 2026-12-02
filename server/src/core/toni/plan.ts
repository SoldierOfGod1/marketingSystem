/**
 * Toni's planner: the owner's idea in, a lesson plan out, on Haiku.
 *
 * Kept small on purpose. The model returns about a hundred tokens of JSON —
 * who, where, what is counted, how many, and the YouTube text — and code
 * writes the rest (see lesson.ts). A revision sends the previous plan back
 * with the change, rather than the whole conversation.
 */
import { z } from "zod";
import { complete } from "../claude.js";
import type { ExplainerPlan } from "./explainer.js";
import { CONTAINERS, ITEMS, LessonPlanSchema, type LessonPlan } from "./lesson.js";

export const TONI_MODEL = "claude-haiku-5-5";
const CHECK_MODEL = "claude-sonnet-5-5";

const SYSTEM = `You are Toni, who plans Shorts for Curiosity Chronicles, a YouTube channel teaching South African children aged 6–9, with Zuri the chameleon.
Reply with ONE JSON object and nothing else, of one of two kinds.

MATHS ("groups of": groups × per, found by skip counting):
{"kind":"groups","name":string,"place":string,"item":one of ${JSON.stringify(ITEMS)},"container":one of ${JSON.stringify(CONTAINERS)},"groups":2-4,"per":2-6 or 10,"title":string,"description":string,"tags":string[]}
- name: a South African child's first name. place: a short phrase starting with a preposition ("at the spaza shop", "in her garden").
- container "hen" means counting chicken legs: item must be "legs" and per 2. Otherwise item is never "legs".
- title: under 70 characters, a question, one emoji, ending " | Maths for Kids".

ENGLISH (phonics: one letter and the sound it makes; the words are chosen for you):
{"kind":"phonics","letter":"a"-"z","title":string,"description":string,"tags":string[]}
- Use this for anything about English, letters, sounds, phonics, the alphabet or reading.
- letter: the one the owner names; if none, the next letter after the previous plan's, else "a".
- title: under 70 characters, naming the letter and its sound, one emoji, ending " | Phonics for Kids".

SCIENCE EXPLAINER (a "why" or "how" question children ask, answered simply and truthfully):
{"kind":"explainer","question":string,"emoji":string,"hook":string,"steps":[{"say":string,"emoji":string,"caption":string,"more":[{"emoji":string,"caption":string}] (0-2)}] (3-4),"wow":{"say":string,"emoji":string,"caption":string,"more":[{"emoji":string,"caption":string}] (0-2)},"recap":string,"title":string,"description":string,"tags":string[]}
- Use this for any "why/how/what" question, explainer, or topic about nature, space, animals, the body or everyday things.
- Zuri speaks every line: warm, funny and kind — a silly comparison or a gentle joke a 6-year-old gets (sneezy noses, giggling sunbeams), never mean, scary or gross-out.
- Facts must be correct and simple: say what scientists know, no made-up numbers, nothing a teacher would have to un-teach. Compare to things children know (a ball, a bath, a playground).
- question: under 48 characters, ends with "?". hook: under 170 characters. Children swipe away in the first seconds, so the first three words must grab them: a surprising true fact ("Your bones are..."), a challenge ("Can you guess..."), or a "what if" — never "Hello", "Today we", "Let's learn" or "Have you ever wondered". Then ask the question in a fun way.
- each step: say = 1–2 short sentences under 170 characters, one idea each, building to the answer; caption = 2–5 words on screen; emoji = 1–3 emoji, nothing else.
- more: extra pictures shown in turn while that line is spoken, in the order the sentence says them. Each must show the thing being said right then (a real example, the next stage), never decoration.
- wow: one surprising true fact. recap: the whole answer in one sentence under 130 characters.
- title: under 70 characters, the question, one emoji, ending " | Science for Kids".

Titles are what a parent and child see first: lead with the most curious, concrete part (a number, an animal, a surprise), in plain words a 6-year-old knows. Kind and true: no fear, no "you won't believe", no ALL CAPS, nothing the video does not deliver.
All kinds: no < or > anywhere. description: 2 short sentences for parents and teachers, then one question inviting families to answer in the comments ("What should Zuri count next?"), then "Learn something new every day with Zuri the chameleon." tags: up to 8, lowercase.
A revision keeps the kind unless the owner asks for the other subject.`;

export class PlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanError";
  }
}

/** The start of a reply on one line, for logs and errors: a usage-limit or sign-in message reads very differently from a bad plan. */
export const replyStart = (text: string): string => text.replace(/\s+/g, " ").trim().slice(0, 140);

/** The first {...} in the reply: models sometimes wrap JSON in a code fence. */
function firstObject(text: string): unknown {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new PlanError("Toni did not reply with a plan");
  return JSON.parse(text.slice(start, end + 1));
}

const CHECK_SYSTEM = `You are the science editor of a children's education channel. Check this script, written for children aged 4 to 9, before it is published with no other human review.
Reply with ONE JSON object and nothing else: {"problems":string[]}. Empty means it may publish.
List a problem only for: a false or misleading claim, something a teacher would have to un-teach (a friendly simplification is fine), an unsafe suggestion a child might copy, anything scary or unkind, or a picture (emoji) that contradicts the words.
Each problem says what is wrong and what is true, in one sentence.`;

/** What the checker found wrong; empty means clear. An unreadable reply counts as a problem, so it fails closed. */
export async function factCheck(plan: ExplainerPlan): Promise<string[]> {
  const result = await complete({ system: CHECK_SYSTEM, prompt: JSON.stringify(plan), model: CHECK_MODEL, maxTokens: 800 });
  if (result.mode === "mock") return ["the fact checker could not be reached"];
  try {
    const parsed = z.object({ problems: z.array(z.string()) }).safeParse(firstObject(result.text));
    return parsed.success ? parsed.data.problems : ["the fact checker's reply could not be read"];
  } catch {
    return ["the fact checker's reply could not be read"];
  }
}

export async function planLesson(idea: string, previous?: LessonPlan): Promise<LessonPlan> {
  const base = previous
    ? `Current plan: ${JSON.stringify(previous)}\nChange it as the owner asks: ${idea}`
    : `The owner's idea: ${idea}`;

  let prompt = base;
  let last = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const result = await complete({ system: SYSTEM, prompt, model: TONI_MODEL, maxTokens: 2000 });
    last = result.text;
    if (result.mode === "mock") {
      throw new PlanError("Claude is not reachable from the server — check Claude Code is installed and signed in");
    }
    let parsed: unknown;
    try {
      parsed = firstObject(result.text);
    } catch {
      prompt = `${base}\nYour last reply was not valid JSON. Reply with the JSON object only.`;
      continue;
    }
    const plan = LessonPlanSchema.safeParse(parsed);
    if (plan.success) return plan.data;
    prompt = `${base}\nYour last plan broke these rules, fix them: ${plan.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`;
  }
  throw new PlanError(`Toni could not make a plan that fits — try saying it another way (last reply: "${replyStart(last)}")`);
}
