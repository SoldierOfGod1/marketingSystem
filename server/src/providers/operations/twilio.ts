/**
 * Twilio SMS — Operations layer.
 * Real: Twilio Messages API (basic auth = AccountSid:AuthToken).
 * Mock: deterministic message SID.
 */
import { BaseProvider, mockId } from "../base.js";
import { config } from "../../config.js";

export interface SmsInput {
  to: string;
  body: string;
}

export class TwilioProvider extends BaseProvider {
  constructor() {
    super({ key: "twilio", name: "Twilio SMS", layer: "operations" });
  }

  get configured(): boolean {
    return Boolean(
      config.twilioAccountSid && config.twilioAuthToken && config.twilioFromNumber,
    );
  }
  protected get missingDetail(): string {
    return "Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM_NUMBER to send live SMS.";
  }

  async sendSms(input: SmsInput) {
    return this.call<{ sid: string; to: string; status: string }>(
      "sendSms",
      async () => {
        const url = `https://api.twilio.com/2010-04-01/Accounts/${config.twilioAccountSid}/Messages.json`;
        const auth =
          "Basic " +
          Buffer.from(`${config.twilioAccountSid}:${config.twilioAuthToken}`).toString("base64");
        const body = new URLSearchParams({
          To: input.to,
          From: config.twilioFromNumber!,
          Body: input.body,
        });
        const res = await this.http<{ sid: string; status: string }>(url, {
          method: "POST",
          headers: {
            Authorization: auth,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body,
        });
        return { data: { sid: res.sid, to: input.to, status: res.status }, externalId: res.sid };
      },
      () => {
        const sid = mockId("SM");
        return { data: { sid, to: input.to, status: "queued" }, externalId: sid };
      },
    );
  }
}
