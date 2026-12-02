import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { needsReconnect, readRunStatus, runStatus, statusPath, writeRunStatus } from "../../core/toni/runStatus.js";

const NOW = new Date("2026-11-28T13:35:00Z");

describe("the weekly run's status", () => {
  it("is ok only when every slot was planned and nothing failed", () => {
    expect(runStatus({ week: "2026-11-30", planned: 7, of: 7, problems: [] }, NOW)).toMatchObject({ ok: true, reconnect: false, at: "2026-11-28T13:35:00.000Z" });
    expect(runStatus({ planned: 0, of: 7, problems: [] }, NOW).ok).toBe(false);
    expect(runStatus({ planned: 7, of: 7, problems: ["d2026-12-01: build failed"] }, NOW).ok).toBe(false);
  });

  it("flags a YouTube reconnect from Google's refusal", () => {
    expect(needsReconnect(["performance not read: Google rejected the stored authorisation — reconnect the account"])).toBe(true);
    expect(needsReconnect(["invalid_grant"])).toBe(true);
    expect(needsReconnect(["2026-11-30: fact check failed"])).toBe(false);
  });

  it("keeps the problem list short enough to show", () => {
    const status = runStatus({ planned: 0, of: 7, problems: Array.from({ length: 40 }, () => "x".repeat(1000)) }, NOW);
    expect(status.problems).toHaveLength(20);
    expect(status.problems[0]!.length).toBe(300);
  });

  it("writes and reads back, and reads a missing or damaged file as null", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "toni-status-"));
    expect(readRunStatus(dir)).toBeNull();
    const status = runStatus({ week: "2026-11-30", planned: 7, of: 7, problems: [] }, NOW);
    writeRunStatus(dir, status);
    expect(readRunStatus(dir)).toEqual(status);
    writeFileSync(statusPath(dir), "{not json");
    expect(readRunStatus(dir)).toBeNull();
  });
});
