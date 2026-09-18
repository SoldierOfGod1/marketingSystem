"use client";
/**
 * Full-screen image viewer for the post preview. No dependencies.
 * Esc closes, arrow keys step through, focus returns to where it was.
 * Rendered into <body> so no transformed ancestor can trap `position: fixed`.
 */
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { PostMedia } from "../../lib/businesses";
import { IconX, IconChevron, IconChevronLeft } from "../icons";

export function Lightbox({
  images, index, onIndex, onClose,
}: {
  images: readonly PostMedia[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const count = images.length;
  const current = images[index];

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      else if (e.key === "ArrowRight" && count > 1) onIndex((index + 1) % count);
      else if (e.key === "ArrowLeft" && count > 1) onIndex((index - 1 + count) % count);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, count, onIndex, onClose]);

  if (!current) return null;

  return createPortal(
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={current.alt ?? "Post image"}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="lightbox-bar">
        <span className="tnum">{count > 1 ? `${index + 1} of ${count}` : ""}{current.alt ? `${count > 1 ? " — " : ""}${current.alt}` : ""}</span>
        <button ref={closeRef} className="btn icon-btn" onClick={onClose} aria-label="Close image (Esc)">
          <IconX width={18} height={18} />
        </button>
      </div>

      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img key={current.url} src={current.url} alt={current.alt ?? ""} />

      {count > 1 && (
        <>
          <button
            className="btn icon-btn nav-arrow"
            style={{ left: 16 }}
            onClick={() => onIndex((index - 1 + count) % count)}
            aria-label="Previous image"
          >
            <IconChevronLeft width={18} height={18} />
          </button>
          <button
            className="btn icon-btn nav-arrow"
            style={{ right: 16 }}
            onClick={() => onIndex((index + 1) % count)}
            aria-label="Next image"
          >
            <IconChevron width={18} height={18} />
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}
