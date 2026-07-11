/**
 * SendGrid Email — Operations layer.
 * Real: SendGrid v3 mail/send (Bearer API key). Mock: deterministic message id.
 */
import { BaseProvider, mockId } from "../base.js";
import { config } from "../../config.js";

export interface EmailInput {
  to: string;
  subject: string;
  html: string;
}

export class SendGridProvider extends BaseProvider {
  constructor() {
    super({ key: "sendgrid", name: "SendGrid Email", layer: "operations" });
  }

  get configured(): boolean {
    return Boolean(config.sendgridApiKey && config.sendgridFromEmail);
  }
  protected get missingDetail(): string {
    return "Set SENDGRID_API_KEY and SENDGRID_FROM_EMAIL to send live email.";
  }

  async sendEmail(input: EmailInput) {
    return this.call<{ messageId: string; to: string }>(
      "sendEmail",
      async () => {
        const url = "https://api.sendgrid.com/v3/mail/send";
        const res = await fetch(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.sendgridApiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            personalizations: [{ to: [{ email: input.to }] }],
            from: { email: config.sendgridFromEmail },
            subject: input.subject,
            content: [{ type: "text/html", value: input.html }],
          }),
        });
        if (!res.ok) {
          const text = await res.text();
          throw new Error(`SendGrid HTTP ${res.status}: ${text.slice(0, 300)}`);
        }
        // SendGrid returns the id in a response header, 202 with empty body.
        const messageId = res.headers.get("x-message-id") ?? mockId("sg");
        return { data: { messageId, to: input.to }, externalId: messageId };
      },
      () => {
        const id = mockId("sg");
        return { data: { messageId: id, to: input.to }, externalId: id };
      },
    );
  }
}
