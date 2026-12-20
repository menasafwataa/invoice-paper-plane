import { describe, expect, it } from "vitest";
import { dropVouchers, paymentKey } from "./backup";

/**
 * استرجاع نسخة فوق داتا موجودة: السند اللي الحساب شايله بالفعل ما يتكتبش تاني.
 *
 * المطابقة كانت «نفس الطرف والمبلغ واليوم»، فدفعتين ٥٠٠ من نفس العميل في نفس اليوم واحدة منهم
 * كانت بتتشال من النسخة غلط. المطابقة بقت بالـ**id** الأول.
 */
const voucher = (o: Record<string, unknown>) => ({
  id: "p1",
  party_type: "customer",
  party_id: "c1",
  amount: 500,
  direction: "in",
  created_at: "2026-12-10T10:00:00",
  ...o,
});

describe("سندات الاسترجاع", () => {
  it("نفس الـid على الحساب: يتشال", () => {
    const { kept, dropped } = dropVouchers([voucher({})], {
      existingIds: new Set(["p1"]),
      skippedInvoiceIds: new Set(),
      wholeLedgerThere: false,
      left: new Map(),
    });
    expect(dropped).toBe(1);
    expect(kept).toHaveLength(0);
  });

  it("دفعتين بنفس المبلغ واليوم وid مختلف: الاتنين يفضلوا", () => {
    const { kept, dropped } = dropVouchers([voucher({ id: "a" }), voucher({ id: "b" })], {
      existingIds: new Set(),
      skippedInvoiceIds: new Set(),
      wholeLedgerThere: false,
      left: new Map(),
    });
    expect(dropped).toBe(0);
    expect(kept.map((r) => r["id"])).toEqual(["a", "b"]);
  });

  it("سند مربوط بفاتورة اتخطت برقمها: يتشال", () => {
    const { dropped } = dropVouchers([voucher({ id: "x", invoice_id: "inv1" })], {
      existingIds: new Set(),
      skippedInvoiceIds: new Set(["inv1"]),
      wholeLedgerThere: false,
      left: new Map(),
    });
    expect(dropped).toBe(1);
  });

  it("الدفتر كله موجود: سنداته ما تتكتبش تاني", () => {
    const { dropped } = dropVouchers([voucher({ id: "y" })], {
      existingIds: new Set(),
      skippedInvoiceIds: new Set(),
      wholeLedgerThere: true,
      left: new Map(),
    });
    expect(dropped).toBe(1);
  });

  it("سند مطابق لسند موجود بالعدد (من غير id): يتخطى بعدد مراته", () => {
    // على الحساب سند واحد مطابق، وفي النسخة سندين مطابقين ⇒ واحد بس يتكتب.
    const left = new Map<string, number>([[paymentKey(voucher({})), 1]]);
    const { kept, dropped } = dropVouchers([voucher({ id: "n1" }), voucher({ id: "n2" })], {
      existingIds: new Set(),
      skippedInvoiceIds: new Set(),
      wholeLedgerThere: false,
      left,
    });
    expect(dropped).toBe(1);
    expect(kept).toHaveLength(1);
  });
});
