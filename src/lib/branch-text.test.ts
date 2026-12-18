import { describe, expect, it } from "vitest";
import { branchScopeText, computeBranchView, narrowed, viewForChoice } from "./branch-scope";
import { stockText } from "@/components/app/BranchScope";
import type { Product } from "./types";

const branches = [{ id: "A", name: "المعادي" }, { id: "B", name: "مدينة نصر" }];
const p = { id: "p", name: "x", unit: "كيس", qty: 12 } as Product;

describe("branch wording", () => {
  it("names the branch on a printed or shared report, and says when it does not know", () => {
    expect(branchScopeText(computeBranchView("owner", "A", branches))).toBe("الفرع: المعادي");
    expect(branchScopeText(computeBranchView("owner", null, branches))).toContain("كل الفروع");
    expect(branchScopeText(computeBranchView("owner", null, branches))).toContain("مش معروف");
    expect(branchScopeText(computeBranchView("owner", "A", [branches[0]!]))).toBe("");
  });

  it("lets the invoices list look at another branch or all of them", () => {
    const v = computeBranchView("owner", "A", branches);
    expect(viewForChoice(v, "B")).toMatchObject({ filtering: true, branchId: "B" });
    expect(viewForChoice(v, "all").filtering).toBe(false);
    expect(viewForChoice(v, "active")).toBe(v);
    // A rep cannot look at another branch: the server never gave him its rows.
    const rep = computeBranchView("rep", "B", branches, "A");
    expect(viewForChoice(rep, "B")).toBe(rep);
  });

  it("shows the branch's shelves and the company total, never the total alone under a branch", () => {
    const v = computeBranchView("owner", "A", branches);
    const txt = stockText(p, v, new Map([["p", { qty: 5, unplaced: 0 }]]));
    expect(txt).toContain("في الفرع");
    expect(txt).toContain("5");
    expect(txt).toContain("12");
    // No stock line for this item in the branch is zero in that branch, not the company figure.
    expect(stockText(p, v, new Map())).toContain("0");
    // A rep's rows are his branch's and his shelves are too: he gets the branch line, not the total alone.
    const rep = computeBranchView("rep", "B", branches, "A");
    expect(narrowed(rep)).toBe(true);
    expect(stockText(p, rep, new Map([["p", { qty: 3, unplaced: 0 }]]))).toContain("في الفرع");
    // With no figures on the device at all the plain line stands: it never passes for a zero.
    expect(stockText(p, rep, null)).not.toContain("في الفرع");
  });
});
