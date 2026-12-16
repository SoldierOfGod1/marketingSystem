/**
 * Kairo's hands: the only things the Grok orchestrator can do.
 *
 * Three kinds of tool, and deliberately no fourth:
 *   read      look at the business (numbers, queue, reviews, drafts, activity)
 *   delegate  ask a specialist agent (Nova, Beacon, Spark, Quill, Relay) for work
 *   draft     put work in front of the owner as a PENDING approval or a draft
 *
 * Nothing here publishes, sends, spends or deletes. Publishing happens only when
 * the owner approves in the dashboard (see publishing.ts), so a wrong or
 * manipulated model can at worst fill the approval queue, and `MAX_DRAFTS`
 * bounds even that.
 *
 * The business is fixed when the tools are made. No tool takes a business id
 * from the model, so a run can never read or write another tenant's data.
 */
import { tool, type ToolSet } from "ai";
import path from "node:path";
import { z } from "zod";
import { agents } from "../../agents/registry.js";
import { snapshot } from "../../data/analytics.js";
import { db } from "../../data/db.js";
import { complete } from "../claude.js";
import { submitSocialPost } from "../publishing.js";
import { readRunStatus } from "../toni/runStatus.js";
import { VIDEO_DIR } from "../toni/studio.js";
import type { Business } from "../../types.js";

/** Pending items one run may create. A plan for a week is five or six; ten is a runaway. */
export const MAX_DRAFTS = 10;

const SOCIAL = ["meta", "instagram", "tiktok", "youtube", "buffer"] as const;
const SPECIALISTS = ["nova", "beacon", "spark", "quill", "relay"] as const;

const clip = (text: string, n: number): string => (text.length > n ? `${text.slice(0, n)}…` : text);

export interface ToolContext {
  business: Business;
  /** Approval ids this run created, in order; the run row records them. */
  created: string[];
  /** Overridable for tests, so no test calls Claude. */
  askSpecialist?: (system: string, prompt: string) => Promise<string>;
}

async function claudeSpecialist(system: string, prompt: string): Promise<string> {
  const r = await complete({ system, prompt, maxTokens: 700 });
  return r.text;
}

/**
 * Claim a draft slot, synchronously, before any await. Grok calls tools in
 * parallel, so a check on `created` alone would let a burst of calls all pass
 * before the first one saved. A slot is not given back if the draft fails.
 */
function claimDraft(slots: { used: number }): void {
  if (slots.used >= MAX_DRAFTS) {
    throw new Error(`This run has already put ${MAX_DRAFTS} items in front of the owner; stop drafting and summarise.`);
  }
  slots.used++;
}

export function kairoTools(ctx: ToolContext): ToolSet {
  const { business } = ctx;
  const id = business.id;
  const ask = ctx.askSpecialist ?? claudeSpecialist;
  const slots = { used: ctx.created.length };

  return {
    // ── read ────────────────────────────────────────────────────
    business_overview: tool({
      description: "The business's headline numbers, funnel and which channels are live (connected) or mock (not connected).",
      inputSchema: z.object({}),
      execute: async () => {
        const s = await snapshot(id);
        return {
          business: { name: business.name, slug: business.slug, timezone: business.timezone },
          kpis: s.kpis,
          funnel: s.funnel,
          channels: s.channels.map((c) => ({ key: c.key, layer: c.layer, mode: c.mode, metric: c.metric })),
        };
      },
    }),

    list_approvals: tool({
      description: "Items in the owner's approval queue. Check this before drafting so nothing is drafted twice.",
      inputSchema: z.object({
        status: z.enum(["pending", "approved", "published", "failed", "rejected"]).optional(),
        limit: z.number().int().min(1).max(25).default(15),
      }),
      execute: async ({ status, limit }) => {
        const list = await db.listApprovals(id, { status, limit });
        return list.map((a) => ({
          id: a.id, kind: a.kind, channel: a.channel, status: a.status,
          title: typeof a.payload.title === "string" ? a.payload.title : null,
          excerpt: typeof a.payload.excerpt === "string" ? a.payload.excerpt : null,
          createdAt: a.createdAt, scheduledFor: a.scheduledFor, failureReason: a.failureReason,
        }));
      },
    }),

    list_reviews: tool({
      description: "Customer reviews, newest first.",
      inputSchema: z.object({ unansweredOnly: z.boolean().default(true) }),
      execute: async ({ unansweredOnly }) => {
        const list = await db.listReviews(id);
        return list
          .filter((r) => !unansweredOnly || !r.respondedAt)
          .slice(0, 20)
          .map((r) => ({ id: r.id, author: r.author, rating: r.rating, text: clip(r.text, 400), platform: r.platform, createdAt: r.createdAt }));
      },
    }),

    list_drafts: tool({
      description: "Content drafts already written (blog posts, emails), newest first.",
      inputSchema: z.object({ limit: z.number().int().min(1).max(20).default(10) }),
      execute: async ({ limit }) => {
        const list = await db.listDrafts(id);
        return list.slice(0, limit).map((d) => ({ id: d.id, title: d.title, channel: d.channel, excerpt: clip(d.body, 300), createdAt: d.createdAt }));
      },
    }),

    recent_activity: tool({
      description: "What has happened lately: publishes, failures, syncs, messages.",
      inputSchema: z.object({ limit: z.number().int().min(1).max(30).default(15) }),
      execute: async ({ limit }) => {
        const list = await db.listEvents(id, limit);
        return list.map((e) => ({ type: e.type, at: e.at, data: clip(JSON.stringify(e.data), 300) }));
      },
    }),

    ...(business.slug === "curiosity-chronicles" ? {
      toni_status: tool({
        description: "How Toni's last weekly video run went: videos planned, and any problems (failed uploads, voice errors).",
        inputSchema: z.object({}),
        execute: async () => readRunStatus(path.join(VIDEO_DIR, "plans")) ?? { note: "Toni has not run yet." },
      }),
    } : {}),

    // ── delegate ────────────────────────────────────────────────
    ask_specialist: tool({
      description:
        "Hand a piece of work to a specialist and get their answer back. nova: social posts; beacon: local SEO and review replies; " +
        "spark: paid ads advice; quill: blog and long-form; relay: email and SMS copy. Give them the facts they need; they cannot see the data.",
      inputSchema: z.object({
        specialist: z.enum(SPECIALISTS),
        task: z.string().min(10).max(3000),
      }),
      execute: async ({ specialist, task }) => {
        const agent = agents.find((a) => a.name.toLowerCase() === specialist);
        if (!agent) throw new Error(`no specialist called ${specialist}`);
        const system = `${agent.systemPrompt}\nYou are ${agent.name}, working for ${business.name}. Reply with the finished work only.`;
        return { specialist: agent.name, answer: clip(await ask(system, task), 4000) };
      },
    }),

    // ── draft (pending only) ────────────────────────────────────
    submit_social_post: tool({
      description:
        "Put a social post in the owner's approval queue. It is NOT published: the owner approves it in the dashboard first. " +
        "Only for channels the overview shows as live, unless the goal says otherwise.",
      inputSchema: z.object({
        channel: z.enum(SOCIAL),
        title: z.string().min(3).max(80),
        message: z.string().min(10).max(2200),
        link: z.string().url().optional(),
        notes: z.string().max(500).optional().describe("Why this post, for the owner."),
      }),
      execute: async ({ channel, title, message, link, notes }) => {
        claimDraft(slots);
        const approval = await submitSocialPost(id, channel, { title, message, link, notes: notes ? `Kairo: ${notes}` : "Drafted by Kairo" });
        ctx.created.push(approval.id);
        return { approvalId: approval.id, status: approval.status };
      },
    }),

    draft_review_reply: tool({
      description: "Put a reply to a customer review in the owner's approval queue. Nothing is sent to the customer.",
      inputSchema: z.object({
        reviewId: z.string().min(1),
        reply: z.string().min(10).max(1500),
      }),
      execute: async ({ reviewId, reply }) => {
        claimDraft(slots);
        const review = (await db.listReviews(id)).find((r) => r.id === reviewId);
        if (!review) throw new Error(`no review ${reviewId} for this business; call list_reviews for real ids`);
        const approval = await db.addApproval(id, {
          kind: "review_reply",
          channel: review.platform,
          urgent: review.rating <= 2,
          payload: {
            title: `Reply to ${review.author} (${review.rating}★)`,
            excerpt: clip(reply, 180),
            reviewId, author: review.author, rating: review.rating, reviewText: clip(review.text, 1000), message: reply,
            notes: "Drafted by Kairo",
          },
        });
        ctx.created.push(approval.id);
        return { approvalId: approval.id, status: approval.status };
      },
    }),

    save_draft: tool({
      description: "Save a blog post or email as a draft for the owner to edit. Nothing is published or sent.",
      inputSchema: z.object({
        channel: z.enum(["wordpress", "email", "sms"]),
        title: z.string().min(3).max(140),
        body: z.string().min(20).max(20000),
      }),
      execute: async ({ channel, title, body }) => {
        claimDraft(slots);
        const draft = await db.addDraft(id, { title, body, channel, tags: ["kairo"], source: "ai-writer" });
        return { draftId: draft.id };
      },
    }),
  };
}

/** Every tool name Kairo can ever be given. The safety test pins this list. */
export const KAIRO_TOOL_NAMES = [
  "business_overview", "list_approvals", "list_reviews", "list_drafts", "recent_activity", "toni_status",
  "ask_specialist", "submit_social_post", "draft_review_reply", "save_draft",
] as const;
