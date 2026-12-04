import { describe, expect, it } from "vitest";
import { linesCoverPeriod } from "./data";
import { NEEDS_CONNECTION, NeedsConnectionError, isNetworkFailure } from "./offline-errors";

/**
 * The two questions every screen asks before it says anything: can the device answer this period,
 * and is this failure the connection or a real refusal from the server.
 */
describe("offline answers", () => {
  it("answers a period that starts inside the saved window", () => {
    expect(linesCoverPeriod("2026-09-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z")).toBe(true);
    expect(linesCoverPeriod("2026-09-01T00:00:00.000Z", "2026-09-01T00:00:00.000Z")).toBe(true);
  });

  it("refuses a period that starts before it, and the whole history", () => {
    expect(linesCoverPeriod("2026-09-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z")).toBe(false);
    expect(linesCoverPeriod("2026-09-01T00:00:00.000Z", null)).toBe(false);
  });

  it("answers everything when every line was saved", () => {
    expect(linesCoverPeriod(null, null)).toBe(true);
    expect(linesCoverPeriod(null, "2026-01-01T00:00:00.000Z")).toBe(true);
  });

  it("tells a lost connection apart from a server refusal", () => {
    expect(isNetworkFailure(new NeedsConnectionError())).toBe(true);
    expect(isNetworkFailure(new Error("Failed to fetch"))).toBe(true);
    // PostgREST refusals carry a code: they are answers, and are shown as they are.
    expect(isNetworkFailure(Object.assign(new Error("duplicate key"), { code: "23505" }))).toBe(false);
    expect(isNetworkFailure(Object.assign(new Error("row-level security"), { code: "42501" }))).toBe(false);
  });

  it("has words for both", () => {
    expect(NEEDS_CONNECTION.length).toBeGreaterThan(0);
  });
});
