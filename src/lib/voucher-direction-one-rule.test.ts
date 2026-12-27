import { describe, expect, it } from "vitest";
import { buildReport, directionOf } from "./accounting";
import type { Payment } from "./types";

/**
 * **الاتجاه دالة واحدة** (٢٧ ديسمبر ٢٠٢٦) — من قياس مخزن مينا: سبع سندات، خمسة منهم (المكتوبين من
 * الموبايل) **مفتاح `direction` فيهم مش موجود خالص**، واتنين `out`. `/payments` كان بيمرّر على
 * `directionOf` (الناقص = الطبيعي = `in` للعميل)، والتقارير كانت بتقرا الخام — فطلعت ٤٤٥ بدل ٥٠٠
 * لنفس السندات.
 *
 * القاعدة اللي التست بيحرسها: **مفيش قراءة خام لـ`direction` في حساب** — التحصيلات = سندات
 * الدخل، والصرف للعملاء سطر لوحده.
 */
const v = (o: Record<string, unknown>) =>
  ({
    id: "p", party_type: "customer", party_id: "c1", amount: 0, direction: null,
    created_at: "2026-12-27T01:00:00Z", ...o,
  }) as unknown as Payment;

const receipts = [
  v({ id: "RC1", amount: 200, created_at: "2026-12-26T15:01:00Z" }), // المفتاح مش موجود
  v({ id: "RC2", amount: 100, created_at: "2026-12-27T01:11:00Z" }),
  v({ id: "RC3", amount: 100, party_id: "c2", created_at: "2026-12-27T01:26:00Z" }),
  v({ id: "RC4", amount: 100, invoice_id: "s1", created_at: "2026-12-27T02:11:00Z" }),
];
const paidOut = [
  v({ id: "PV1", amount: 25, direction: "out", created_at: "2026-12-27T01:16:00Z" }),
  v({ id: "PV2", amount: 30, direction: "out", created_at: "2026-12-27T01:17:00Z" }),
];

describe("السندات: directionOf هي الحكم", () => {
  it("مفتاح الاتجاه الناقص = الطبيعي للطرف (عميل ⇒ in)", () => {
    expect(directionOf({ party_type: "customer", direction: undefined as never })).toBe("in");
    expect(directionOf({ party_type: "supplier", direction: undefined as never })).toBe("out");
    expect(directionOf({ party_type: "customer", direction: "out" })).toBe("out");
  });

  it("التحصيلات = ٥٠٠ (السندات الأربعة) والصرف للعملاء = ٥٥ في سطره", () => {
    const r = buildReport([], [], [], "all", new Date("2026-12-27T12:00:00Z"), [...receipts, ...paidOut] as never);
    expect(r.collections).toBe(500);
    expect(r.customerPaid).toBe(55);
    expect(r.cashIn).toBe(500);
  });

  it("البصمة قبل/بعد: نفس الحالة لو السندين `out` بقوا بلا اتجاه (شكل الموبايل) ⇒ التحصيل ٥٥٥", () => {
    const asMobile = [
      ...receipts,
      v({ id: "PV1", amount: 25, created_at: "2026-12-27T01:16:00Z" }),
      v({ id: "PV2", amount: 30, created_at: "2026-12-27T01:17:00Z" }),
    ];
    const r = buildReport([], [], [], "all", new Date("2026-12-27T12:00:00Z"), asMobile as never);
    // بلا اتجاه = دخل للعميل، فالمجموع ٥٥٥ — ودي الحالة اللي لازم تتسجّل من الجهاز باتجاه صريح.
    expect(r.collections).toBe(555);
    expect(r.customerPaid).toBe(0);
  });
});
