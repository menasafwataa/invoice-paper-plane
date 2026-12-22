import { describe, expect, it } from "vitest";
import { voucherRowsNotInList } from "./local-payments";
import type { Payment } from "./types";

/**
 * **السند المرفوض ما يتحسبش في الرصيد** (٢٢ ديسمبر ٢٠٢٦).
 *
 * الفلتر كان بيسأل عن `"failed"` — كلمة مش موجودة في البرنامج أصلًا؛ اللي بيتكتب فعلًا `"refused"`.
 * يعني السند اللي السيرفر رفضه كان بيفضل في سندات الجهاز، وبيتخصم من رصيد العميل للأبد.
 */
const voucher = { id: "p1", party_type: "customer", party_id: "c1", amount: 300, direction: "in" } as unknown as Payment;

describe("سند رفضه السيرفر", () => {
  it("بيتشال من اللي بيتحسب في الرصيد", () => {
    const rows = voucherRowsNotInList([voucher], { p1: { sync: "refused", at: 1 } }, new Set());
    expect(rows).toEqual([]);
  });

  it("ولسه ما اترفعش (pending) بيتحسب — السند محفوظ ومحسوب", () => {
    const rows = voucherRowsNotInList([voucher], { p1: { sync: "pending", at: 1 } }, new Set());
    expect(rows.length).toBe(1);
  });

  it("اللي ظاهر في القايمة بيتشال (بيتحسب من القايمة)", () => {
    const rows = voucherRowsNotInList([voucher], {}, new Set(["p1"]));
    expect(rows).toEqual([]);
  });
});
