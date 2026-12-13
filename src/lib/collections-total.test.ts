import { describe, expect, it } from "vitest";

import { bucketTotals, headlineTotal } from "./collections-total";

/**
 * The headline used to be dashed out while the rows under it were real numbers computed on the
 * device. It is the sum of the rows on screen now, so the rep can add the list up himself.
 */
const row = (owed: number, d0_30 = owed) => ({ d0_30, d31_60: 0, d61_90: 0, over90: 0, owed });

describe("the collections headline", () => {
  it("is the sum of the rows on the screen", () => {
    const rows = [row(1000), row(250.5), row(0)];
    expect(headlineTotal(rows)).toBe(1250.5);
  });

  it("matches the four tiles added together when the buckets add up to the row", () => {
    const rows = [row(300, 300), { d0_30: 200, d31_60: 500, d61_90: 0, over90: 0, owed: 700 }, row(0, 0)];
    const tiles = bucketTotals(rows).reduce((sum, b) => sum + b.value, 0);
    expect(tiles).toBe(headlineTotal(rows));
  });

  it("follows the rows it is printed over, whatever the buckets say", () => {
    // The figure over the list is the sum of the figures in it, so the two can never disagree.
    const rows = [{ d0_30: 0, d31_60: 0, d61_90: 0, over90: 0, owed: 900 }];
    expect(headlineTotal(rows)).toBe(900);
  });

  it("reads zero for an empty list instead of a number from somewhere else", () => {
    expect(headlineTotal([])).toBe(0);
    expect(bucketTotals([]).every((b) => b.value === 0)).toBe(true);
  });
});
