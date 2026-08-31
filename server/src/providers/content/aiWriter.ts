/**
 * AI Writing Assistant — Content layer.
 * Wraps the Claude core client to produce channel-ready drafts. Always "live"
 * in the sense that it delegates to the Claude client (which itself mock-falls-back).
 */
import { BaseProvider } from "../base.js";
import { complete } from "../../core/claude.js";
import { claudeConfigured } from "../../core/claude.js";
import type { Channel } from "../../types.js";

export interface WriteInput {
  topic: string;
  channel: Channel;
  tone?: string;
  audience?: string;
}

const SYSTEM = `You are the content writer on a small-business marketing team.
Write concise, specific, human copy. Lead with the customer outcome. One clear CTA.
Match the channel's format and length norms. No hype, no filler.`;

export class AiWriterProvider extends BaseProvider {
  constructor() {
    super({ key: "ai-writer", name: "AI Writing Assistant", layer: "content" });
  }

  get configured(): boolean {
    return claudeConfigured();
  }
  protected get missingDetail(): string {
    return "Sign in to Claude Code and set CLAUDE_BACKEND=agent for live generation (mock drafts otherwise).";
  }

  async write(input: WriteInput) {
    const prompt = [
      `Channel: ${input.channel}`,
      `Topic: ${input.topic}`,
      input.audience ? `Audience: ${input.audience}` : "",
      input.tone ? `Tone: ${input.tone}` : "",
      "",
      "Write the post now.",
    ]
      .filter(Boolean)
      .join("\n");

    // Delegates to the Claude client; report the client's real mode.
    return this.call<{ title: string; body: string; channel: Channel }>(
      "write",
      async () => {
        const r = await complete({ system: SYSTEM, prompt, maxTokens: 700 });
        return {
          data: {
            title: input.topic,
            body: r.text,
            channel: input.channel,
          },
        };
      },
      // Only reached when the Claude key is absent; produce a structured mock.
      () => ({
        data: {
          title: input.topic,
          body: `Draft for ${input.channel}: ${input.topic}.\n\nLead with the outcome, one CTA. (mock)`,
          channel: input.channel,
        },
      }),
    );
  }
}
