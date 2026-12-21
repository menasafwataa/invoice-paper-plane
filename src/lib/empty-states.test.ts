import { describe, expect, it } from "vitest";
import { emptyRankText, type ProfitRanking } from "@/lib/profit-rank";
import { installStatsView } from "@/lib/install-stats";

/**
 * Two screens said nothing when they had something to say.
 *
 * The profit list printed «لا مبيعات» over a sale whose line had no cost recorded - the invoices
 * screen showed that sale - and the devices screen sat on its skeleton for ever offline, a title
 * with an empty page under it.
 */

const rank = (over: Partial<ProfitRanking>): ProfitRanking => ({
  items: [],
  invoices: [],
  skippedLines: 0,
  skippedSales: 0,
  totalProfit: 0,
  ...over,
});

describe("the profit list when it has no rows", () => {
  it("says there were no sales when there really were none", () => {
    expect(emptyRankText(rank({}), "item")).toContain("لا مبيعات");
  });

  it("says the sales existed but their cost is missing, and keeps the count", () => {
    const text = emptyRankText(rank({ skippedLines: 3, skippedSales: 1500 }), "item");
    expect(text).not.toContain("لا مبيعات");
    expect(text).toContain("3");
    expect(text).toContain("1,500");
    expect(text).toContain("تكلفة");
  });
});

describe("the devices screen", () => {
  const base = { allowed: true, online: true, isPending: false, isError: false, hasStats: true };

  it("says it needs the connection instead of loading for ever", () => {
    expect(installStatsView({ ...base, online: false, isPending: true })).toBe("offline");
  });

  it("still refuses a non-owner first", () => {
    expect(installStatsView({ ...base, allowed: false, online: false })).toBe("not-owner");
  });

  it("reads the rest of the states in order", () => {
    expect(installStatsView({ ...base, isPending: true })).toBe("loading");
    expect(installStatsView({ ...base, isError: true })).toBe("error");
    expect(installStatsView({ ...base, hasStats: false })).toBe("empty");
    expect(installStatsView(base)).toBe("ready");
  });
});
