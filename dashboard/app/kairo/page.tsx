"use client";
/**
 * Mission control: businesses on the left, Kairo working in the middle, the
 * outbox of things waiting for your approval on the right.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ThemeToggle } from "../components/ThemeToggle";
import { AppFrame } from "../components/Shell";
import { ApprovalQueue } from "../components/portfolio/ApprovalQueue";
import { BizMark, HealthDot } from "../components/portfolio/bits";
import { KairoConsole } from "../components/kairo/KairoConsole";
import { api } from "../lib/api";
import { BUSINESSES, toUiApproval, type Approval, type BusinessSlug } from "../lib/businesses";

type Scope = BusinessSlug | "all";

export default function KairoPage() {
  const [scope, setScope] = useState<Scope>("all");
  const [approvals, setApprovals] = useState<readonly Approval[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // One request per business: only the scoped endpoint returns approval content.
  const load = useCallback(async () => {
    try {
      const results = await Promise.all(
        BUSINESSES.map(async (b) => (await api.approvals(b.slug)).approvals.map((row) => toUiApproval(row, b.slug))),
      );
      setApprovals(results.flat());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not reach the API");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const decide = useCallback(async (item: Approval, decision: "approved" | "rejected", scheduledFor?: string) => {
    await api.decide(item.business, item.id, decision, scheduledFor);
    await load();
  }, [load]);
  const unschedule = useCallback(async (item: Approval) => { await api.unschedule(item.business, item.id); await load(); }, [load]);
  const retry = useCallback(async (item: Approval) => { await api.retry(item.business, item.id); await load(); }, [load]);

  const pending = useMemo(() => {
    const counts = {} as Record<BusinessSlug, number>;
    for (const b of BUSINESSES) counts[b.slug] = 0;
    for (const a of approvals) if ((a.status ?? "pending") === "pending") counts[a.business] += 1;
    return counts;
  }, [approvals]);
  const pendingTotal = Object.values(pending).reduce((n, c) => n + c, 0);

  return (
    <AppFrame page="kairo" active="kairo" pendingCount={pendingTotal} mobileAction={<ThemeToggle />}>
      <main className="mc">
        <nav className="mc-rail" aria-label="Businesses">
          <div className="mc-rail-head">
            <span>Businesses</span>
            <span className="hide-sm"><ThemeToggle /></span>
          </div>
          <button
            type="button"
            className={`mc-biz ${scope === "all" ? "is-on" : ""}`}
            aria-pressed={scope === "all"}
            onClick={() => setScope("all")}
          >
            <span className="mc-biz-all" aria-hidden>{BUSINESSES.length}</span>
            <span className="mc-biz-name">All businesses</span>
            {pendingTotal > 0 && <span className="mc-count">{pendingTotal}</span>}
          </button>
          {BUSINESSES.map((b) => (
            <button
              key={b.slug}
              type="button"
              className={`mc-biz ${scope === b.slug ? "is-on" : ""}`}
              aria-pressed={scope === b.slug}
              style={{ ["--biz" as string]: `var(${b.accent})` }}
              onClick={() => setScope(b.slug)}
            >
              <BizMark business={b} size={26} />
              <span className="mc-biz-name">
                {b.short}
                <span className="mc-biz-model">{b.model}</span>
              </span>
              <HealthDot health={b.health} size={7} />
              {pending[b.slug] > 0 && <span className="mc-count">{pending[b.slug]}</span>}
            </button>
          ))}
        </nav>

        <div className="mc-centre">
          <KairoConsole scope={scope === "all" ? null : scope} onRunFinished={load} />
        </div>

        <aside id="outbox" className="mc-outbox" aria-label="Outbox">
          <ApprovalQueue
            approvals={approvals}
            scope={scope}
            onDecide={decide}
            onRetry={retry}
            onUnschedule={unschedule}
            loading={loading}
            error={error}
          />
        </aside>
      </main>
    </AppFrame>
  );
}
