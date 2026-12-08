import { describe, expect, it } from "vitest";
import { compareNewest, compareOldest } from "./invoice-order";

const at = "2026-12-08T10:00:00Z";
const inv = (id: string, number: string | null, created_at = at) => ({ id, number, created_at });

describe("invoice order", () => {
  it("newest first by time", () => {
    const rows = [inv("a", "1", "2026-12-07T10:00:00Z"), inv("b", "2", "2026-12-08T10:00:00Z")];
    expect(rows.sort(compareNewest).map((r) => r.id)).toEqual(["b", "a"]);
  });
  it("the same time falls to the higher number first, 10632 before 10631 before 10630", () => {
    const rows = [inv("x", "10630"), inv("y", "10631"), inv("z", "10632")];
    expect(rows.sort(compareNewest).map((r) => r.number)).toEqual(["10632", "10631", "10630"]);
  });
  it("numbers compare as numbers, not text (9 is before 10)", () => {
    const rows = [inv("a", "ق-00009"), inv("b", "ق-00010"), inv("c", "ق-00100")];
    expect(rows.sort(compareNewest).map((r) => r.number)).toEqual(["ق-00100", "ق-00010", "ق-00009"]);
  });
  it("oldest is the exact reverse", () => {
    const rows = [inv("x", "10630"), inv("y", "10631"), inv("z", "10632")];
    expect(rows.sort(compareOldest).map((r) => r.number)).toEqual(["10630", "10631", "10632"]);
  });
  it("an invoice with no number never shuffles between two looks", () => {
    const rows = [inv("b", null), inv("a", null)];
    expect([...rows].sort(compareNewest).map((r) => r.id)).toEqual([...rows].reverse().sort(compareNewest).map((r) => r.id));
  });
});
