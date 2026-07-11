/**
 * Vector Database (Context Memory) — the orchestrator's long-term memory.
 *
 * Default: an in-process cosine-similarity store (zero setup, boots anywhere).
 * Production: swap `embed()` for a real embedding model and this class for a
 * pgvector/sqlite-vec-backed store — the interface stays identical.
 */
import { nanoid } from "nanoid";
import { createLogger } from "../../logger.js";
import type { MemoryRecord } from "../../types.js";

const log = createLogger("core:memory");

interface StoredVector {
  record: MemoryRecord;
  vector: number[];
}

/**
 * Cheap deterministic embedding: hashed bag-of-words into a fixed vector.
 * Good enough for local relevance ranking; replace with a real embedding API
 * (Voyage, OpenAI, etc.) in production by swapping this one function.
 */
export function embed(text: string, dims = 128): number[] {
  const v = new Array<number>(dims).fill(0);
  const tokens = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  for (const t of tokens) {
    let h = 0;
    for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
    const idx = Math.abs(h) % dims;
    v[idx]! += 1;
  }
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += (a[i] ?? 0) * (b[i] ?? 0);
  return dot; // vectors are pre-normalised
}

export class VectorStore {
  private items: StoredVector[] = [];

  async add(
    kind: MemoryRecord["kind"],
    text: string,
    metadata: Record<string, unknown> = {},
  ): Promise<MemoryRecord> {
    const record: MemoryRecord = {
      id: nanoid(),
      kind,
      text,
      metadata,
      createdAt: new Date().toISOString(),
    };
    this.items.push({ record, vector: embed(text) });
    log.debug("memory added", { id: record.id, kind });
    return record;
  }

  /** Return the top-k most relevant memories for a query. */
  async search(query: string, k = 5): Promise<Array<MemoryRecord & { score: number }>> {
    if (this.items.length === 0) return [];
    const q = embed(query);
    return this.items
      .map((it) => ({ ...it.record, score: cosine(q, it.vector) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }

  async recent(k = 10): Promise<MemoryRecord[]> {
    return this.items.slice(-k).map((i) => i.record).reverse();
  }

  size(): number {
    return this.items.length;
  }
}

export const memory = new VectorStore();
