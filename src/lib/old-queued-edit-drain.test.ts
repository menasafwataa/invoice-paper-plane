import { beforeEach, describe, expect, it } from "vitest";
import { enqueueInvoiceUpdate, flushQueue, readQueue } from "./offline-queue";
import type { NewInvoice } from "./data";

const inv = (total: number, paid: number): NewInvoice =>
  ({ invoice_type: "credit_sale", party_id: "p1", party_name: "x", subtotal: total, discount: 0, total, paid_amount: paid, notes: null }) as NewInvoice;

beforeEach(() => localStorage.clear());

// A queue entry written by the build before this one (an edit that carries its excess as a payment)
// is still on the phone after the upgrade. These tests say what the new code does with it.
describe("an edit queued by the previous version, drained by this one", () => {
  const legacyExtra = { id: "v-old", party_type: "customer" as const, party_id: "p1", party_name: "x", amount: 9178.5, notes: "دفعة مع تعديل فاتورة", method: "نقدي", reference: null };

  /**
   * The entry as the build before #364 wrote it: the excess rode on the entry itself as a payment.
   * That build is what put it there, so the test writes the field the same way instead of going
   * through the current signature, which no longer takes it.
   */
  const queueLegacyEdit = () => {
    enqueueInvoiceUpdate("u1", "inv-1", inv(11821.5, 11821.5), [], 1000, undefined);
    for (const k of Object.keys(localStorage)) {
      const raw = localStorage.getItem(k);
      if (!raw || !raw.includes("inv-1")) continue;
      let list: unknown;
      try {
        list = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!Array.isArray(list)) continue;
      for (const e of list as Record<string, unknown>[]) {
        if (e["invoiceId"] === "inv-1") e["extraPayment"] = legacyExtra;
      }
      localStorage.setItem(k, JSON.stringify(list));
    }
    return readQueue("u1")[0];
  };

  it("sends the edit and its payment once, with the payment's own id", async () => {
    queueLegacyEdit();
    const updates: string[] = [];
    const payments: { id?: string; amount: number }[] = [];
    const r = await flushQueue("u1", async () => undefined, () => true, async (p) => void payments.push(p), async (id, inv, items) => {
      updates.push(id);
      return { total: inv.total, subtotal: inv.subtotal, invoice_items: items };
    });
    expect(updates).toEqual(["inv-1"]);
    expect(payments.map((p) => [p.id, p.amount])).toEqual([["v-old", 9178.5]]);
    expect(r.remaining).toBe(0);
    expect(readQueue("u1")).toHaveLength(0);
  });

  it("a payment answer that never comes keeps the entry, and the retry sends the same id (no second row)", async () => {
    queueLegacyEdit();
    const ids: (string | undefined)[] = [];
    let fail = true;
    const send = async (p: { id?: string }) => {
      ids.push(p.id);
      if (fail) throw new Error("timeout: lost answer");
    };
    await flushQueue("u1", async () => undefined, () => true, send, async (_id, inv, items) => ({ total: inv.total, subtotal: inv.subtotal, invoice_items: items }));
    fail = false;
    await flushQueue("u1", async () => undefined, () => true, send, async (_id, inv, items) => ({ total: inv.total, subtotal: inv.subtotal, invoice_items: items }));
    expect(ids.every((i) => i === "v-old")).toBe(true);
  });

  it("editing the same invoice again leaves one entry, and no second voucher", () => {
    queueLegacyEdit();
    expect(readQueue("u1")[0]?.extraPayment?.id).toBe("v-old");
    // The newer build sends the whole paid amount with the edit and has no excess voucher of its
    // own, so the replaced entry is the only one: the old voucher is not sent a second time.
    enqueueInvoiceUpdate("u1", "inv-1", inv(11821.5, 11821.5), [], 2000, undefined);
    const q = readQueue("u1");
    expect(q).toHaveLength(1);
    expect(q[0]?.extraPayment).toBeUndefined();
  });
});
