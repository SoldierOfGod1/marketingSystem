/**
 * Post media on disk.
 *
 * Each business keeps the images and videos its posts use in
 * `businesses/<slug>/media/`. An approval names a file by bare name only; this
 * module is the one place that turns that name into a path, and it refuses
 * anything that could step outside the folder — the name arrives in a request
 * body and the result is both served to the browser and uploaded to Facebook.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** `marketingSystem/businesses`, resolved from this file so cwd does not matter. */
export const BUSINESSES_ROOT = path.resolve(HERE, "..", "..", "..", "businesses");

/** A bare file name: no separators, no leading dot, nothing `..`-shaped. */
export const MEDIA_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,60}$/;

const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
};

export type MediaType = "image" | "video";

export function mediaContentType(file: string): string | null {
  return CONTENT_TYPES[path.extname(file).toLowerCase()] ?? null;
}

export function mediaTypeOf(file: string): MediaType | null {
  const type = mediaContentType(file);
  if (!type) return null;
  return type.startsWith("video/") ? "video" : "image";
}

/** Absolute path of an existing media file, or null for anything unsafe or absent. */
export function resolveMediaFile(slug: string, file: string, root: string = BUSINESSES_ROOT): string | null {
  if (!SLUG.test(slug) || !MEDIA_FILE_NAME.test(file) || file.includes("..")) return null;
  if (!mediaContentType(file)) return null;

  const folder = path.resolve(root, slug, "media");
  const full = path.resolve(folder, file);
  if (path.dirname(full) !== folder) return null;

  try {
    return fs.statSync(full).isFile() ? full : null;
  } catch {
    return null;
  }
}
