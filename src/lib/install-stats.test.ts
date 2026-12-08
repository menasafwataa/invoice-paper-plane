import { describe, expect, it } from "vitest";
import { installStats } from "./install-stats";

const NOW = Date.parse("2026-12-08T02:00:00Z");
const day = (n: number) => new Date(NOW - n * 24 * 60 * 60 * 1000).toISOString();

const row = (device_id: string, app_version: string, days: number) => ({
  device_id,
  app_version,
  last_seen_at: day(days),
});

describe("installStats", () => {
  it("says nothing at all when there is nothing to count", () => {
    expect(installStats([], NOW)).toBeNull();
  });

  it("counts a phone once even when it appears under two versions", () => {
    const out = installStats([row("a", "v1", 1), row("a", "v2", 1)], NOW)!;
    expect(out.devices).toBe(1);
    expect(out.versions).toHaveLength(2);
  });

  it("counts a phone as active only when it opened in the last seven days", () => {
    const out = installStats(
      [row("a", "v1", 1), row("b", "v1", 6), row("c", "v1", 8), row("d", "v1", 30)],
      NOW,
    )!;
    expect(out.devices).toBe(4);
    expect(out.active7).toBe(2);
  });

  it("keeps the seven-day edge inside the window", () => {
    const out = installStats([row("a", "v1", 7)], NOW)!;
    expect(out.active7).toBe(1);
  });

  it("counts each version's phones separately, newest version first", () => {
    const out = installStats(
      [row("a", "v1", 9), row("b", "v1", 8), row("c", "v2", 1)],
      NOW,
    )!;
    expect(out.versions.map((v) => [v.version, v.devices])).toEqual([
      ["v2", 1],
      ["v1", 2],
    ]);
  });

  it("names an empty version rather than showing a blank row", () => {
    const out = installStats([row("a", "", 1), row("b", "v3", 2)], NOW)!;
    expect(out.versions.map((v) => v.version)).toContain("غير معروف");
  });

  it("shortens a full commit sha so it fits the screen", () => {
    const out = installStats([row("a", "99ae5e7c1b2a3d4e5f60718293a4b5c6d7e8f901", 1)], NOW)!;
    expect(out.versions[0]!.short).toBe("99ae5e7");
    expect(out.versions[0]!.version).toBe("99ae5e7c1b2a3d4e5f60718293a4b5c6d7e8f901");
  });

  it("reports the newest open across every row", () => {
    const out = installStats([row("a", "v1", 5), row("b", "v1", 1)], NOW)!;
    expect(out.lastOpen).toBe(day(1));
  });

  it("ignores a row with no device id", () => {
    expect(installStats([{ device_id: "", app_version: "v1", last_seen_at: day(1) }], NOW)).toBeNull();
  });
});
