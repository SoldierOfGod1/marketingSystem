"use client";
import { useMemo, useState } from "react";
import type { Contact } from "../lib/api";
import { STAGE_BADGE } from "../lib/constants";
import { Badge, Empty } from "./primitives";

type SortKey = "name" | "stage" | "source" | "updatedAt";

const COLS: { key: SortKey; label: string }[] = [
  { key: "name", label: "Contact" },
  { key: "stage", label: "Stage" },
  { key: "source", label: "Source" },
  { key: "updatedAt", label: "Updated" },
];

export function ContactsTable({ contacts }: { contacts: Contact[] }) {
  const [sort, setSort] = useState<SortKey>("updatedAt");
  const [dir, setDir] = useState<1 | -1>(-1);

  const rows = useMemo(() => {
    return [...contacts].sort((a, b) => {
      const av = String(a[sort] ?? "").toLowerCase();
      const bv = String(b[sort] ?? "").toLowerCase();
      return av < bv ? -dir : av > bv ? dir : 0;
    });
  }, [contacts, sort, dir]);

  const toggle = (k: SortKey) => {
    if (k === sort) setDir((d) => (d === 1 ? -1 : 1));
    else { setSort(k); setDir(1); }
  };

  if (contacts.length === 0) return <Empty icon="🗂️" title="No contacts" message="The CRM will fill as leads arrive." />;

  return (
    <div style={{ overflow: "auto", maxHeight: 420, borderRadius: 10, border: "1px solid var(--border)" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr>
            {COLS.map((c) => (
              <th
                key={c.key}
                onClick={() => toggle(c.key)}
                aria-sort={sort === c.key ? (dir === 1 ? "ascending" : "descending") : "none"}
                style={{
                  position: "sticky", top: 0, zIndex: 2, textAlign: "left",
                  background: "var(--surface)", color: "var(--muted)",
                  padding: "11px 14px", fontWeight: 700, fontSize: 12.5,
                  letterSpacing: ".03em", borderBottom: "1px solid var(--border)", cursor: "pointer", whiteSpace: "nowrap",
                }}
              >
                {c.label}{sort === c.key ? (dir === 1 ? " ↑" : " ↓") : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="tr-hover" style={{ borderBottom: "1px solid var(--border)" }}>
              <td style={{ padding: "10px 14px" }}>
                <div style={{ fontWeight: 600 }}>{r.name}</div>
                <div className="muted" style={{ fontSize: 11.5 }}>{r.email ?? r.phone ?? "—"}</div>
              </td>
              <td style={{ padding: "10px 14px" }}>
                <Badge label={r.stage} cls={STAGE_BADGE[r.stage] ?? "b-grey"} />
              </td>
              <td style={{ padding: "10px 14px" }} className="muted">{r.source}</td>
              <td style={{ padding: "10px 14px" }} className="muted mono" >{new Date(r.updatedAt).toLocaleDateString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
