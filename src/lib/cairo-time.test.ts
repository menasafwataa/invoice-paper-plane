import { describe, expect, it } from "vitest";
import { addDays, cairoDay, cairoMonth, firstOfMonth, lastOfMonth, weekdayOf } from "./cairo-time";

describe("the Cairo day", () => {
  it("counts a sale at 1 AM as that morning, not the day before", () => {
    // 2026-12-03 01:30 in Cairo is 2026-12-02 23:30 UTC.
    expect(cairoDay("2026-12-02T23:30:00Z")).toBe("2026-12-03");
    expect(cairoDay("2026-12-03T21:59:00Z")).toBe("2026-12-03");
  });

  it("turns over at Cairo midnight", () => {
    expect(cairoDay("2026-12-03T21:59:59Z")).toBe("2026-12-03");
    expect(cairoDay("2026-12-03T22:00:00Z")).toBe("2026-12-04");
  });

  it("gives the Cairo month on the first minutes of a month", () => {
    expect(cairoMonth("2026-11-30T22:30:00Z")).toBe("2026-12");
  });
});

describe("day arithmetic", () => {
  it("crosses months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });

  it("knows the edges of a month", () => {
    expect(firstOfMonth("2026-12")).toBe("2026-12-01");
    expect(lastOfMonth("2026-12")).toBe("2026-12-31");
    expect(lastOfMonth("2026-02")).toBe("2026-02-28");
    expect(lastOfMonth("2028-02")).toBe("2028-02-29");
  });

  it("names the weekday of a day key", () => {
    // 2026-12-03 is a Thursday.
    expect(weekdayOf("2026-12-03")).toBe(4);
  });
});
