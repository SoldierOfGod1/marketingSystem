"use client";
/**
 * Connect a business's vendor accounts.
 *
 * Per business, because that is how the credentials are stored — ExpressBNB's
 * Instagram token and Dripfontein's are different rows and must never be
 * confused for one another.
 *
 * Two rules this panel follows without exception. A secret is write-only: it is
 * typed once, sent once, and never read back, so there is no "show" toggle and
 * no populated field to copy from. And "connected" is reported by the server
 * from a row existing, never assumed locally after a successful POST — an
 * optimistic tick that outlives a failed write is how you end up believing an
 * account is live when it is not.
 */
import { useCallback, useEffect, useState } from "react";
import { Panel } from "../primitives";
import { api, type CredentialSummary } from "../../lib/api";
import { BUSINESS_BY_SLUG, type BusinessSlug } from "../../lib/businesses";

interface ProviderSpec {
  id: string;
  label: string;
  /** What to paste, in the words the vendor uses for it. */
  secretLabel: string;
  hint: string;
  /** Set when the account cannot go live today however correct the secret is. */
  blocked?: string;
}

/**
 * Grouped by how quickly each can actually start working, because that is the
 * order worth doing them in — not alphabetically, and not by how interesting
 * the platform is.
 */
const READY_NOW: ProviderSpec[] = [
  {
    id: "wordpress",
    label: "WordPress",
    secretLabel: "Application password",
    hint: "WP Admin → Users → Profile → Application Passwords. Works immediately.",
  },
  {
    id: "googleBusinessProfile",
    label: "Google Business Profile",
    secretLabel: "OAuth access token",
    hint: "Local SEO and review capture. Works immediately once authorised.",
  },
  {
    id: "sendgrid",
    label: "SendGrid",
    secretLabel: "API key",
    hint: "Transactional email. Works immediately.",
  },
  {
    id: "twilio",
    label: "Twilio",
    secretLabel: "Auth token",
    hint: "SMS. Works immediately.",
  },
];

const NEEDS_REVIEW: ProviderSpec[] = [
  {
    id: "instagram",
    label: "Instagram",
    secretLabel: "Page access token",
    hint: "Posting to a business account goes through the Meta Graph API.",
    blocked: "Meta app review required before publishing is permitted",
  },
  {
    id: "meta",
    label: "Facebook",
    secretLabel: "Page access token",
    hint: "Same Meta app and the same review as Instagram.",
    blocked: "Meta app review required before publishing is permitted",
  },
  {
    id: "tiktok",
    label: "TikTok",
    secretLabel: "Access token",
    hint: "Drafts queue for approval meanwhile.",
    blocked: "Posting deferred to its own approval track — store the token now if you have it",
  },
];

function Row({
  spec, connected, slug, onChanged,
}: {
  spec: ProviderSpec;
  connected: CredentialSummary | undefined;
  slug: BusinessSlug;
  onChanged: () => Promise<void>;
}) {
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!secret.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.connect(slug, spec.id, secret.trim());
      // Clear immediately — the value is stored and must not linger in a field
      // where a screenshot or a shoulder would catch it.
      setSecret("");
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not save");
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.disconnect(slug, spec.id);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not disconnect");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ padding: "12px 0", borderBottom: "1px solid var(--border)" }}>
      <div className="between" style={{ gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
        <span className="row" style={{ gap: 8 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{spec.label}</span>
          {connected
            ? <span className="badge b-green">connected</span>
            : <span className="badge b-grey">not connected</span>}
          {spec.blocked && <span className="badge b-amber">needs approval</span>}
        </span>
        {connected && (
          <button
            className="btn"
            style={{ height: 28, paddingInline: 10, fontSize: 12 }}
            disabled={busy}
            onClick={disconnect}
          >
            Disconnect
          </button>
        )}
      </div>

      <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.4, marginBottom: 8 }}>
        {spec.hint}
        {spec.blocked && <><br />{spec.blocked}.</>}
      </div>

      <div className="row" style={{ gap: 8 }}>
        <input
          type="password"
          value={secret}
          disabled={busy}
          onChange={(e) => setSecret(e.target.value)}
          placeholder={connected ? `Replace ${spec.secretLabel.toLowerCase()}` : spec.secretLabel}
          aria-label={`${spec.label} ${spec.secretLabel}`}
          autoComplete="off"
          spellCheck={false}
          style={{ flex: 1, minWidth: 0, height: 32, fontSize: 12.5 }}
        />
        <button
          className="btn btn-primary"
          style={{ height: 32, paddingInline: 13, fontSize: 12 }}
          disabled={busy || !secret.trim()}
          onClick={submit}
        >
          {busy ? "…" : connected ? "Rotate" : "Connect"}
        </button>
      </div>

      {connected && (
        <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
          Stored {new Date(connected.rotatedAt ?? connected.connectedAt).toLocaleDateString()}
          {connected.rotatedAt ? " (rotated)" : ""} · encrypted, never shown again
        </div>
      )}

      {error && (
        <div style={{ fontSize: 11.5, marginTop: 6, color: "var(--neg)" }} role="alert">{error}</div>
      )}
    </div>
  );
}

export function ConnectAccounts({ slug }: { slug: BusinessSlug }) {
  const [available, setAvailable] = useState(true);
  const [reason, setReason] = useState<string | null>(null);
  const [stored, setStored] = useState<CredentialSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.credentials(slug);
      setAvailable(res.available);
      setReason(res.reason ?? null);
      setStored(res.credentials);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not load");
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  const byProvider = new Map(stored.map((c) => [c.provider, c]));
  const business = BUSINESS_BY_SLUG[slug];

  return (
    <Panel
      title="Connected accounts"
      right={<span className="muted" style={{ fontSize: 12 }}>{business.short}</span>}
    >
      {error && (
        <div style={{ fontSize: 12.5, color: "var(--neg)", marginBottom: 10 }} role="alert">{error}</div>
      )}

      {!available ? (
        <div
          style={{
            padding: "12px 14px", borderRadius: 10, background: "var(--tint-grey)",
            fontSize: 12.5, lineHeight: 1.5,
          }}
        >
          {reason ?? "Credential storage is not configured."}
          <div className="muted" style={{ marginTop: 6 }}>
            Until then, providers read their keys from <code style={{ fontFamily: "var(--font-mono)" }}>.env</code> as
            before — connecting per business is what needs the key.
          </div>
        </div>
      ) : (
        <>
          <div className="muted" style={{ fontSize: 12, marginBottom: 10, lineHeight: 1.45 }}>
            Secrets are encrypted before they are stored and are never displayed again — to
            change one, paste a new one. Each is held against {business.short} alone.
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".07em", color: "var(--text-2)", marginTop: 6 }}>
            Works today
          </div>
          {READY_NOW.map((spec) => (
            <Row key={spec.id} spec={spec} connected={byProvider.get(spec.id)} slug={slug} onChanged={load} />
          ))}

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".07em", color: "var(--text-2)", marginTop: 16 }}>
            Social — token can be stored now, publishing waits on Meta
          </div>
          {NEEDS_REVIEW.map((spec) => (
            <Row key={spec.id} spec={spec} connected={byProvider.get(spec.id)} slug={slug} onChanged={load} />
          ))}
        </>
      )}
    </Panel>
  );
}
