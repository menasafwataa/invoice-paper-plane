import { beforeEach, describe, expect, it, vi } from "vitest";

let active: string | null = "A";
let serverBranch: string | null = "A";
let online = true;
const setCalls: string[] = [];
vi.mock("./scope", async () => {
  const actual = await vi.importActual<typeof import("./scope")>("./scope");
  return {
    ...actual,
    activeBranchId: () => active,
    activeCompanyId: () => "c1",
    setServerBranch: async (_c: string, b: string) => {
      if (!online) throw new Error("Failed to fetch");
      setCalls.push(b);
      serverBranch = b;
    },
  };
});

import { branchBadge, branchNoteText, computeBranchView, filterByBranch, narrowed, stockByBranch } from "./branch-scope";
import { resetPin, withServerBranch } from "./branch-pin";
import { enqueueInvoice, flushQueue, readQueue } from "./offline-queue";
import type { NewInvoice } from "./data";

const branches = [
  { id: "A", name: "المعادي", is_default: true },
  { id: "B", name: "مدينة نصر" },
];
/**
 * ٣١ ديسمبر ٢٠٢٦: الحفظ بيرفض فاتورة بإجمالي وبلا بنود (`assertInvoiceHasItems`، ٢٧ ديسمبر)،
 * فالـfixture لازم يجيب سطر واحد يطابق إجماليه — ده اللي بيتحفظ فعلًا من الشاشة.
 */
const inv = (total: number): NewInvoice => ({
  invoice_type: "cash_sale",
  party_id: null,
  party_name: "x",
  subtotal: total,
  discount: 0,
  total,
  paid_amount: total,
  notes: null,
  invoice_items: [{ product_id: "p-1", name: "x", qty: 1, price: total, discount: 0, total, unit_factor: 1 }],
} as unknown as NewInvoice);
/** سطر واحد يطابق الإجمالي: الحفظ بيرفض فاتورة بإجمالي وبلا بنود (٢٧ ديسمبر ٢٠٢٦). */
const line = (total: number) => ({ product_id: "p-1", name: "x", qty: 1, price: total, discount: 0, total, unit_factor: 1 }) as never;


describe("branch view", () => {
  it("narrows an owner's rows to the active branch and keeps rows with no branch", () => {
    const v = computeBranchView("owner", "A", branches);
    const rows = [{ id: 1, branch_id: "A" }, { id: 2, branch_id: "B" }, { id: 3, branch_id: null }, { id: 4 }];
    expect(v.filtering).toBe(true);
    expect(filterByBranch(rows, v).map((r) => r.id)).toEqual([1, 3, 4]);
  });

  it("never filters a rep's rows (the server already did) but still names his branch and its shelves", () => {
    const rep = computeBranchView("rep", "B", branches, "A");
    expect(rep.filtering).toBe(false);
    expect(rep.scoped).toBe(true);
    expect(rep.branchId).toBe("A");
    expect(narrowed(rep)).toBe(true);
    // A rep with no branch of his own works in the company's main branch.
    expect(computeBranchView("rep", "B", branches, null).branchId).toBe("A");
    // One branch in the company: nothing to narrow and nothing to say.
    const one = computeBranchView("rep", "A", [branches[0]!], "A");
    expect(one.filtering).toBe(false);
    expect(one.scoped).toBe(false);
    expect(one.multi).toBe(false);
    expect(computeBranchView("owner", "A", [branches[0]!]).filtering).toBe(false);
  });

  it("never hides a rep's own invoice that he made before he was moved to another branch", () => {
    // The server answered for him: a row of his old branch is still his row.
    const rep = computeBranchView("rep", "B", branches, "B");
    const rows = [{ id: 1, branch_id: "A" }, { id: 2, branch_id: "B" }];
    expect(filterByBranch(rows, rep).map((r) => r.id)).toEqual([1, 2]);
  });

  it("says so when the branch on screen is unknown, instead of passing for all branches or zero", () => {
    const none = computeBranchView("owner", null, branches);
    expect(none.filtering).toBe(false);
    expect(none.note).toBe("branch-unknown");
    expect(branchNoteText(none.note)).toContain("لكل الفروع");
    // A branch id that is not in the company any more is also unknown.
    expect(computeBranchView("manager", "Z", branches).note).toBe("branch-unknown");
    // Role not on the device: no guess.
    expect(computeBranchView(null, "A", branches).note).toBe("branch-unknown");
  });

  it("keeps the figures of the chosen branch when only its name was never saved", () => {
    const v = computeBranchView("owner", "A", []);
    expect(v.filtering).toBe(true);
    expect(v.note).toBe("name-unknown");
    expect(filterByBranch([{ branch_id: "B" }, { branch_id: "A" }], v)).toHaveLength(1);
    expect(branchBadge("A", [])).toBe("فرع غير معروف");
    expect(branchBadge("A", branches)).toBe("المعادي");
    expect(branchBadge(null, branches)).toBeNull();
  });
});

describe("stock per branch", () => {
  const warehouses = [{ id: "w1", branch_id: "A" }, { id: "w2", branch_id: "B" }, { id: "w3", branch_id: null }];
  it("sums the shelves of one branch, using the warehouse's branch when the row has none", () => {
    const stock = [
      { product_id: "p", warehouse_id: "w1", qty: 5, branch_id: "A" },
      { product_id: "p", warehouse_id: "w1", qty: 2 },
      { product_id: "p", warehouse_id: "w2", qty: 7, branch_id: "B" },
      { product_id: "p", warehouse_id: "w3", qty: 4 },
      { product_id: "q", warehouse_id: "w2", qty: 9 },
    ];
    const a = stockByBranch(stock, warehouses, "A");
    expect(a.get("p")).toEqual({ qty: 7, unplaced: 4 });
    expect(a.get("q")).toBeUndefined();
    expect(stockByBranch(stock, warehouses, "B").get("q")).toEqual({ qty: 9, unplaced: 0 });
  });
});

describe("a write goes to the branch it was made in", () => {
  beforeEach(() => {
    localStorage.clear();
    setCalls.length = 0;
    resetPin();
    active = "A";
    serverBranch = "A";
    online = true;
  });

  it("an invoice made in branch A while offline is sent once, in A, after the owner moved to B", async () => {
    enqueueInvoice("u1", inv(10), [line(10)], 1000);
    expect(readQueue("u1")[0]?.branchId).toBe("A");
    // The owner switches to B, still offline, and makes another invoice.
    active = "B";
    enqueueInvoice("u1", inv(20), [line(20)], 2000);
    expect(readQueue("u1").map((q) => q.branchId)).toEqual(["A", "B"]);
    // Back online. The server is on A (it never heard about B).
    const seen: Array<{ total: number; serverBranch: string | null }> = [];
    const r = await flushQueue("u1", async (i) => void seen.push({ total: i.total, serverBranch }), () => true);
    expect(r.sent).toBe(2);
    expect(seen).toEqual([{ total: 10, serverBranch: "A" }, { total: 20, serverBranch: "B" }]);
    // Each was sent once and the server is left on the branch the screen is in.
    expect(serverBranch).toBe("B");
    expect(readQueue("u1")).toHaveLength(0);
  });

  it("a write whose branch cannot be set on the server stays queued, never sent into another branch", async () => {
    enqueueInvoice("u1", inv(10), [line(10)], 1000);
    active = "B";
    serverBranch = "B";
    online = false;
    const sent: number[] = [];
    const r = await flushQueue("u1", async (i) => void sent.push(i.total), () => true);
    expect(sent).toEqual([]);
    expect(r.sent).toBe(0);
    expect(readQueue("u1")).toHaveLength(1);
  });

  it("two passes at once do not pin one branch under the other", async () => {
    const order: string[] = [];
    const pin = (b: string, ms: number) =>
      withServerBranch(b, async () => {
        order.push(`start ${b} on ${serverBranch}`);
        await new Promise((r) => setTimeout(r, ms));
        order.push(`end ${b} on ${serverBranch}`);
      });
    active = "A";
    await Promise.all([pin("B", 10), pin("A", 1)]);
    expect(order).toEqual(["start B on B", "end B on B", "start A on A", "end A on A"]);
  });

  it("an entry saved before branches existed is sent as it always was", async () => {
    active = null;
    enqueueInvoice("u1", inv(5), [line(5)], 1000);
    expect(readQueue("u1")[0]?.branchId).toBeUndefined();
    active = "A";
    const r = await flushQueue("u1", async () => undefined, () => true);
    expect(r.sent).toBe(1);
    expect(setCalls).toEqual([]);
  });
});
