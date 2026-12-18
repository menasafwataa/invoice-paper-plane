import { describe, expect, it } from "vitest";
import { inDayWindow } from "./accounting";

/**
 * A period is two Cairo calendar days, and every list on a screen must agree on where it starts.
 *
 * The item-movement screen filtered its transfer rows and its queued rows with
 * `new Date(`${day}T00:00:00`)` (the phone's midnight) while the invoice rows went through
 * `dayStart` (Cairo's midnight). On a phone set to another time zone the two halves of one list
 * covered different hours, so a transfer could vanish from a period the invoices in it belonged to.
 */
describe("a day window", () => {
  const day18 = { from: "2026-12-18", to: "2026-12-18" };

  it("starts and ends at Cairo midnight", () => {
    // Cairo is UTC+2 in December: 00:00 on the 18th is 22:00Z on the 17th.
    expect(inDayWindow("2026-12-17T21:59:59Z", day18)).toBe(false);
    expect(inDayWindow("2026-12-17T22:00:00Z", day18)).toBe(true);
    expect(inDayWindow("2026-12-18T21:59:59Z", day18)).toBe(true);
    expect(inDayWindow("2026-12-18T22:00:00Z", day18)).toBe(false);
  });

  it("covers a two-day window and everything when there is none", () => {
    expect(inDayWindow("2026-12-19T10:00:00Z", { from: "2026-12-18", to: "2026-12-19" })).toBe(true);
    expect(inDayWindow("2026-12-20T10:00:00Z", { from: "2026-12-18", to: "2026-12-19" })).toBe(false);
    expect(inDayWindow("2026-12-20T10:00:00Z", null)).toBe(true);
    expect(inDayWindow("not a date", day18)).toBe(false);
  });
});
