import { describe, expect, it } from "vitest";
import { chequeDay, collectedOn } from "./data";
import { cairoDay } from "./cairo-time";

/**
 * A collected cheque is money on the day it was collected, not on the day written on the paper.
 * Mena's example: a cheque due 20/12 cleared on 14/12 - the customer paid on the 14th, so the
 * balance has to drop on the 14th. It used to carry the due date, and the balance stayed wrong
 * until the due date came round.
 */
describe("collectedOn", () => {
  it("is the day the collection was recorded", () => {
    expect(collectedOn(new Date("2026-12-14T09:00:00Z"))).toBe("2026-12-14T12:00:00.000Z");
    expect(cairoDay(collectedOn(new Date("2026-12-14T09:00:00Z")))).toBe("2026-12-14");
  });

  it("is not the cheque's due date", () => {
    const due = "2026-12-20";
    expect(collectedOn(new Date("2026-12-14T09:00:00Z"))).not.toBe(chequeDay(due));
  });

  it("follows Cairo at the edge of the day, whatever the phone's timezone says", () => {
    // 22:30 UTC on the 14th is 00:30 on the 15th in Cairo: the collection belongs to the 15th.
    expect(cairoDay(collectedOn(new Date("2026-12-14T22:30:00Z")))).toBe("2026-12-15");
  });
});
