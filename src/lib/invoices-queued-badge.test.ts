import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { NewInvoice } from "./data";
import { enqueueInvoiceUpdate, flushQueue, queuedEditIds, readQueue } from "./offline-queue";
import type { InvoiceItem } from "./types";

const inv = (total: number, paid: number): NewInvoice =>
  ({ invoice_type: "cash_sale", party_id: "p1", party_name: "ابناء ابو المكارم المزروه", subtotal: total, discount: 0, total, paid_amount: paid, notes: null }) as NewInvoice;
const items = [{ product_name: "غزل بنات ١٠ ج", qty: 1, price: 105, total: 105 }] as unknown as InvoiceItem[];
const noop = async () => undefined;

beforeEach(() => localStorage.clear());

describe("علامة «لسه ما اتبعتتش» في قايمة الفواتير", () => {
  it("فاتورة عليها تعديل في الطابور ليها علامة، وبعد ما يتبعت العلامة تختفي", async () => {
    enqueueInvoiceUpdate("u1", "inv-1", inv(1380, 1380), items, Date.now());
    expect(queuedEditIds(readQueue("u1")).has("inv-1")).toBe(true);

    // The queue sends it: the entry leaves the device, so the mark has nothing left to mark.
    // الرد لازم يطابق اللي اتبعت (editReachedServer)، وإلا التعديل يفضل في الطابور عن حق.
    await flushQueue("u1", noop, () => true, undefined, async (_id, inv, items) => ({ total: inv.total, subtotal: inv.subtotal, invoice_items: items }));
    expect(readQueue("u1")).toHaveLength(0);
    expect(queuedEditIds(readQueue("u1")).has("inv-1")).toBe(false);
  });

  it("فاتورة جديدة في الطابور مش علامة تعديل", () => {
    // A queued create already carries its own «بانتظار الإرسال» row in the list.
    expect(queuedEditIds([{ localId: "L1", createdAt: 1, invoice: inv(100, 0), items, attempts: 0 }]).size).toBe(0);
  });

  it("القايمة نفسها بترسم العلامة من الطابور المحلي", () => {
    const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoices.tsx"), "utf8");
    expect(src).toMatch(/pendingEdits\.has\(inv\.id\)/);
    expect(src).toContain("لسه ما اتبعتتش");
  });
});
