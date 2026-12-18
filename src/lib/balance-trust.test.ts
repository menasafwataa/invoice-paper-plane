import { describe, expect, it } from "vitest";
import { balanceFigureTrusted } from "./accounting";

const base = {
  counts: { invoices: 10, payments: 4 },
  invoicesOnDevice: 10,
  paymentsOnDevice: 4,
  sameDataVersion: true,
};

describe("رقم الرصيد المؤكد", () => {
  it("مستندات مكتملة ورصيد صفر حقيقي: مؤكد", () => {
    expect(balanceFigureTrusted(base)).toBe(true);
  });

  it("ناقص سند قبض واحد: مش مؤكد", () => {
    expect(balanceFigureTrusted({ ...base, paymentsOnDevice: 3 })).toBe(false);
  });

  it("العدّاد مجهول: مش مؤكد حتى لو الأعداد متساوية", () => {
    expect(balanceFigureTrusted({ ...base, counts: null })).toBe(false);
  });

  it("نسخة قديمة على الجهاز: مش مؤكد حتى لو الأعداد مطابقة", () => {
    expect(balanceFigureTrusted({ ...base, sameDataVersion: false })).toBe(false);
  });

  it("مستند زيادة على السيرفر مش على الجهاز: مش مؤكد", () => {
    expect(balanceFigureTrusted({ ...base, counts: { invoices: 11, payments: 4 } })).toBe(false);
  });
});
