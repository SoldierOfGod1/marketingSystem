import type { EventRow, Contact } from "../lib/api";
import { Avatar, timeAgo } from "./primitives";
import { IconBolt, IconUsers, IconStar, IconInbox, IconPen } from "./icons";

const EVENT_ICON: Record<string, React.ReactNode> = {
  "social.publish": <IconInbox width={14} height={14} />,
  "reviews.synced": <IconStar width={14} height={14} />,
  "report.generated": <IconPen width={14} height={14} />,
  "crm.contact.upsert": <IconUsers width={14} height={14} />,
};
const iconFor = (type: string) => EVENT_ICON[type] ?? <IconBolt width={14} height={14} />;

function label(type: string): string {
  return type.replace(/[._]/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

export function RightRail({ events, contacts }: { events: EventRow[]; contacts: Contact[] }) {
  const notifications = events.slice(0, 4);
  const activities = events.slice(0, 6);
  return (
    <div className="grid" style={{ gap: 24 }}>
      <section id="notifications" style={{ scrollMarginTop: 90 }}>
        <h4 style={{ fontSize: 14, marginBottom: 14 }}>Notifications</h4>
        <div className="grid" style={{ gap: 14 }}>
          {notifications.length === 0 && <span className="muted" style={{ fontSize: 12.5 }}>Nothing yet.</span>}
          {notifications.map((e) => (
            <div key={e.id} className="row" style={{ gap: 11, alignItems: "flex-start" }}>
              <span aria-hidden style={{ display: "grid", placeItems: "center", width: 28, height: 28, borderRadius: 8, background: "var(--tint-sky)", color: "var(--accent)", flex: "none" }}>
                {iconFor(e.type)}
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 500 }}>{label(e.type)}</div>
                <div className="muted" style={{ fontSize: 11 }}>{timeAgo(e.at)}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h4 style={{ fontSize: 14, marginBottom: 14 }}>Activities</h4>
        <div style={{ position: "relative" }}>
          {activities.length === 0 && <span className="muted" style={{ fontSize: 12.5 }}>No activity yet.</span>}
          {activities.map((e, i) => (
            <div key={e.id} className="row" style={{ gap: 11, alignItems: "flex-start", paddingBottom: i < activities.length - 1 ? 14 : 0 }}>
              <span aria-hidden style={{ width: 24, height: 24, borderRadius: "50%", background: "var(--tint-mint)", flex: "none", display: "grid", placeItems: "center", color: "var(--pos)" }}>
                {iconFor(e.type)}
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12.5 }}>{label(e.type)}</div>
                <div className="muted" style={{ fontSize: 11 }}>{timeAgo(e.at)}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h4 style={{ fontSize: 14, marginBottom: 14 }}>Contacts</h4>
        <div className="grid" style={{ gap: 13 }}>
          {contacts.slice(0, 6).map((c) => (
            <div key={c.id} className="row" style={{ gap: 11 }}>
              <Avatar name={c.name} size={28} />
              <span style={{ fontSize: 13 }}>{c.name}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
