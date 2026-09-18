"use client";
/**
 * The post exactly as it will appear on the Facebook Page — page avatar, the
 * full text with its line breaks, every image or video in order, the link.
 * Open by default while it still needs a decision: approving what you have
 * only seen part of is not approving it.
 */
import { useState } from "react";
import type { Approval, Business, PostMedia } from "../../lib/businesses";
import { BizMark } from "./bits";
import { Lightbox } from "./Lightbox";
import { IconDots, IconEye, IconGlobe, IconLink, IconThumb, IconComment, IconShare, IconImage } from "../icons";

const MAX_TILES = 4;

function hostOf(link: string): string {
  try {
    return new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return link;
  }
}

function fileOf(url: string): string {
  const last = url.split("/").pop() ?? url;
  try { return decodeURIComponent(last); } catch { return last; }
}

/** One image tile. A file that fails to load says so — a blank box would read as "no image". */
function ImageTile({
  media, onOpen, more,
}: {
  media: PostMedia; onOpen: () => void; more?: number;
}) {
  const [broken, setBroken] = useState(false);
  if (broken) {
    return (
      <div className="fb-broken" role="img" aria-label="Image failed to load">
        <div>
          <IconImage width={22} height={22} style={{ opacity: .6 }} />
          <div style={{ marginTop: 6 }}>This image did not load: {media.alt ?? fileOf(media.url)}</div>
        </div>
      </div>
    );
  }
  return (
    <button type="button" className="fb-tile" onClick={onOpen} aria-label={`Open image${media.alt ? `: ${media.alt}` : ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={media.url} alt={media.alt ?? ""} loading="lazy" onError={() => setBroken(true)} />
      {more !== undefined && more > 0 && <span className="fb-more" aria-hidden>+{more}</span>}
    </button>
  );
}

function VideoTile({ media }: { media: PostMedia }) {
  const [broken, setBroken] = useState(false);
  if (broken) {
    return <div className="fb-broken">This video did not load: {media.alt ?? fileOf(media.url)}</div>;
  }
  return (
    <video
      className="fb-video"
      src={media.url}
      controls
      preload="metadata"
      playsInline
      aria-label={media.alt ?? "Post video"}
      onError={() => setBroken(true)}
    />
  );
}

function MediaBlock({ media }: { media: readonly PostMedia[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const images = media.filter((m) => m.type === "image");
  const videos = media.filter((m) => m.type === "video");
  const shown = images.slice(0, MAX_TILES);
  const hidden = images.length - shown.length;

  return (
    <>
      {shown.length > 0 && (
        <div className={`fb-media n${shown.length}`}>
          {shown.map((m, i) => (
            <ImageTile
              key={`${m.url}-${i}`}
              media={m}
              onOpen={() => setOpen(i)}
              more={i === shown.length - 1 ? hidden : undefined}
            />
          ))}
        </div>
      )}
      {videos.map((m, i) => <VideoTile key={`${m.url}-${i}`} media={m} />)}
      {open !== null && (
        <Lightbox images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

export function PostPreview({
  item, business, open,
}: {
  item: Approval; business: Business; open: boolean;
}) {
  const media = item.media ?? [];
  const mediaNote = media.length
    ? `${media.length} ${media.length === 1 ? "attachment" : "attachments"}`
    : "text only";

  return (
    <details
      open={open}
      className="post-stage"
      style={{ ["--biz" as string]: `var(${business.accent})` }}
    >
      <summary>
        <IconEye width={15} height={15} />
        <span>Preview — exactly what will be published</span>
        <span style={{ marginLeft: "auto" }}>{mediaNote}</span>
      </summary>

      <article className="fb" aria-label={`Facebook post preview for ${business.name}`}>
        <header className="fb-head">
          <BizMark business={business} size={40} round />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="fb-name">{business.name}</div>
            <div className="fb-when">
              Just now <span aria-hidden>·</span> <IconGlobe width={12} height={12} aria-label="Public" />
            </div>
          </div>
          <IconDots width={20} height={20} style={{ color: "var(--fb-muted)" }} aria-hidden />
        </header>

        {item.body && <div className="fb-text">{item.body}</div>}

        {media.length > 0 && <MediaBlock media={media} />}

        {item.link && (
          <div className="fb-link">
            <IconLink width={15} height={15} style={{ flex: "none" }} />
            <span style={{ minWidth: 0 }}>
              <b>{hostOf(item.link)}</b> <span style={{ opacity: .85 }}>{item.link}</span>
            </span>
          </div>
        )}

        {/* Page chrome only, so the card reads as the real thing. Not interactive. */}
        <div className="fb-bar" aria-hidden>
          <span><IconThumb width={17} height={17} /> Like</span>
          <span><IconComment width={17} height={17} /> Comment</span>
          <span><IconShare width={17} height={17} /> Share</span>
        </div>
      </article>

      {item.notes && (
        <div className="note-you">
          <strong>Note for you (not published):</strong> {item.notes}
        </div>
      )}
    </details>
  );
}
