import { describe, expect, it } from "vitest";
import { uniqueVouchers } from "./paper-account";

/**
 * **عيب ٣٦١: السند بيخصم السندات السابقة مرتين** (٢٤ ديسمبر ٢٠٢٦، مقاس على vc248).
 *
 * `RC-00003` طبع «قبل ٤٨٨ · بعد ٤٧٨» والكشف «٥١٨ → ٥٠٨». الفرق ٣٠ = مجموع السندين السابقين
 * (٢٠ + ١٠) — كل سند اتخصم مرتين لأن نفس السند موجود في الطابور وفي صفوف السيرفر بمعرّفين.
 */
const voucher = (id: string, amount: number, at: string, reference: string | null = null) =>
  ({ id, party_id: "c1", amount, created_at: at, reference }) as never;

describe("سند واحد = صف واحد", () => {
  it("نفس السند بمعرّفين (جهاز/سيرفر) بيتحسب مرة", () => {
    const rows = [voucher("L-1", 20, "2026-12-24T09:00:00Z"), voucher("pay-1", 20, "2026-12-24T09:00:00Z")];
    expect(uniqueVouchers(rows)).toHaveLength(1);
  });

  it("سندان مختلفان بنفس المبلغ في نفس اللحظة بيفضلوا اتنين لو المرجع مختلف", () => {
    const rows = [voucher("a", 10, "2026-12-24T09:00:00Z", "R1"), voucher("b", 10, "2026-12-24T09:00:00Z", "R2")];
    expect(uniqueVouchers(rows)).toHaveLength(2);
  });

  it("المجموع بعد الفلترة = ٣٠ مش ٦٠ (الحالة اللي طلعت ٤٨٨ بدل ٥١٨)", () => {
    const rows = [
      voucher("L-1", 20, "2026-12-24T09:00:00Z"),
      voucher("pay-1", 20, "2026-12-24T09:00:00Z"),
      voucher("L-2", 10, "2026-12-24T10:00:00Z"),
      voucher("pay-2", 10, "2026-12-24T10:00:00Z"),
    ];
    const total = uniqueVouchers(rows).reduce((s, r) => s + Number((r as { amount: number }).amount), 0);
    expect(total).toBe(30);
  });
});
