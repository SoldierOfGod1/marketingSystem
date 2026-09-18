"use client";
import { useMemo, useState } from "react";
import type { Contact } from "../lib/api";
import { STAGE_BADGE } from "../lib/constants";
import { Badge, Empty } from "./primitives";
import { IconUsers } from "./icons";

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

  if (contacts.length === 0) return <Empty icon={<IconUsers width={20} height={20} />} title="No contacts" message="The CRM will fill as leads arrive." />;

  return (
    <div style={{ overflow: "auto", maxHeight: 420, borderRadius: 12, border: "1px solid var(--border)" }}>
      <table className="table">
        <thead>
          <tr>
            {COLS.map((c) => (
              <th
                key={c.key}
                onClick={() => toggle(c.key)}
                aria-sort={sort === c.key ? (dir === 1 ? "ascending" : "descending") : "none"}
              >
                {c.label}{sort === c.key ? (dir === 1 ? " ↑" : " ↓") : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="tr-hover">
              <td>
                <div style={{ fontWeight: 600 }}>{r.name}</div>
                <div className="muted" style={{ fontSize: 11.5 }}>{r.email ?? r.phone ?? "—"}</div>
              </td>
              <td>
                <Badge label={r.stage} cls={STAGE_BADGE[r.stage] ?? "b-grey"} />
              </td>
              <td className="muted">{r.source}</td>
              <td className="muted tnum">{new Date(r.updatedAt).toLocaleDateString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
