const BASE = "https://api.paystack.co";

/** Bound on every Paystack call, so a hung connection cannot stall a job forever. */
const TIMEOUT_MS = 10_000;

/** A deployment problem, not a network one: callers must not treat it as a failed lookup. */
export class PaystackConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaystackConfigError";
  }
}

function secret(): string {
  const k = process.env.PAYSTACK_SECRET_KEY;
  if (!k) throw new PaystackConfigError("PAYSTACK_SECRET_KEY is not set");
  return k;
}

export async function initialiseTransaction(args: {
  reference: string;
  amountCents: number;
  email: string;
}): Promise<{ authorizationUrl: string }> {
  const res = await fetch(`${BASE}/transaction/initialize`, {
    method: "POST",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { Authorization: `Bearer ${secret()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      reference: args.reference,
      amount: args.amountCents, // Paystack takes the minor unit, same as us
      email: args.email,
      currency: "ZAR",
    }),
  });
  if (!res.ok) throw new Error(`Paystack ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { data: { authorization_url: string } };
  return { authorizationUrl: body.data.authorization_url };
}

export async function fetchTransaction(
  reference: string,
): Promise<{ status: string; amountCents: number } | null> {
  const res = await fetch(`${BASE}/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${secret()}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Paystack ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { data: { status: string; amount: number } };
  return { status: body.data.status, amountCents: body.data.amount };
}
