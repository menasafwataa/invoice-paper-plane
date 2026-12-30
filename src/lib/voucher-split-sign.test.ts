import { describe, expect, it } from "vitest";
import { voucherHtml } from "./share";
import type { Payment } from "./types";

/**
 * **سند صرف مقسم: الأجزاء بلا سالب** (٣٠ ديسمبر ٢٠٢٦).
 *
 * الإجمالي بيتطبع `Math.abs(signed)`، والأجزاء كانت بتتطبع بإشارتها — فورق العميل يقرا
 * «المبلغ المصروف ٥٠٠» وتحته «−٣٠٠ · −٢٠٠». مفيش سالب على ورق حد؛ الاتجاه بيقوله عنوان السطر.
 */

const payment = {
  id: "pay-1",
  party_id: "p1",
  party_type: "customer",
  invoice_id: null,
  amount: -500,
  method: "cash",
  reference: null,
  direction: "out",
  notes: null,
  created_at: "2026-12-30T10:00:00+00:00",
} as unknown as Payment;

const parts = [
  { method: "cash", amount: -300, reference: null },
  { method: "wallet", amount: -200, reference: null },
];

describe("voucherHtml: السند المقسم الصادر", () => {
  it("الأجزاء بتتطبع بقيمتها المطلقة، والإجمالي ٥٠٠", () => {
    const html = voucherHtml(null, payment, "محمود", null, parts);
    expect(html).toContain("500");
    expect(html).toContain("300");
    expect(html).toContain("200");
    expect(html).not.toContain("-300");
    expect(html).not.toContain("-200");
  });
});
