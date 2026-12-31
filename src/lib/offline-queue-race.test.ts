import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./scope", async () => {
  const actual = await vi.importActual<typeof import("./scope")>("./scope");
  return { ...actual, activeBranchId: () => null, activeCompanyId: () => "c1", setServerBranch: async () => {} };
});
import { enqueueInvoice, flushQueue, readQueue } from "./offline-queue";
import type { NewInvoice } from "./data";
const inv = (total: number): NewInvoice => ({ invoice_type: "cash_sale", party_id: null, party_name: "x", subtotal: total, discount: 0, total, paid_amount: total, notes: null });
// ٣١ ديسمبر ٢٠٢٦: البنود هي الوسيط التالت، والحفظ بيرفض فاتورة بإجمالي وبلا بنود (٢٧ ديسمبر).
const line = (total: number) => ({ product_id: "p-1", name: "x", qty: 1, price: total, discount: 0, total, unit_factor: 1 }) as never;

describe("invoice queue while a pass is in the air", () => {
  beforeEach(() => localStorage.clear());
  it("an invoice saved while a flush is in the air stays in the queue", async () => {
    let open: () => void = () => {};
    const gate = new Promise<void>((r) => { open = r; });
    enqueueInvoice("u1", inv(10), [line(10)], 1000);
    const pass = flushQueue("u1", async () => { await gate; }, () => true);
    await new Promise((r) => setTimeout(r, 0));
    enqueueInvoice("u1", inv(20), [line(20)], 2000);
    open();
    const r = await pass;
    expect(r.sent).toBe(1);
    expect(readQueue("u1").map((q) => q.invoice.total)).toEqual([20]);
  });
  it("a refusal on one invoice does not erase the one parked behind it", async () => {
    let open: () => void = () => {};
    const gate = new Promise<void>((r) => { open = r; });
    const seen: number[] = [];
    const send = async (i: NewInvoice) => {
      seen.push(i.total);
      await gate;
      throw new Error("new row violates row-level security");
    };
    enqueueInvoice("u1", inv(10), [line(10)], 1000);
    const pass = flushQueue("u1", send, () => true);
    await new Promise((r) => setTimeout(r, 0));
    enqueueInvoice("u1", inv(20), [line(20)], 2000);
    open();
    const r = await pass;
    // The refused one stays with its reason, and the one parked while it was in the air is still there
    // for the next pass instead of being written over.
    expect(seen).toEqual([10]);
    expect(r.failed).toBe(1);
    expect(r.remaining).toBe(2);
    expect(readQueue("u1").map((q) => q.invoice.total)).toEqual([10, 20]);
  });
});
