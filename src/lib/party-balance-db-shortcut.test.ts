import { describe, expect, it } from "vitest";
import { partyBalanceMapOf } from "./pending";

/**
 * **خريطة القاعدة اختصار مش مصدر رقم** (٣١ ديسمبر ٢٠٢٦).
 *
 * القايمة كانت بتاخد الرقم من خريطة `localDbBalances` (صورة وقت بناء القاعدة) قبل ما تحسب من
 * المستندات. لما الصورة تبقى قديمة، أو صف طرف يتغيّر معرّفه تحتها، الكارت بيقول رقم غلط — والكشف
 * بيقول رقم تاني محسوب من المستندات. القاعدة: المحسوب هو الرقم، والخريطة تُستخدم بس لو طابقته.
 */

const customer = { id: "c1", name: "عميل", party_type: "customer" } as never;
const invoice = {
  id: "i1",
  party_id: "c1",
  party_type: "customer",
  invoice_type: "credit_sale",
  number: "S-1",
  total: 1000,
  paid_amount: 0,
  created_at: "2026-12-01T10:00:00.000Z",
} as never;

const view = (db: Map<string, number> | null, invoices: never[] = [invoice]) =>
  partyBalanceMapOf({
    server: undefined,
    serverInvoices: invoices,
    serverPayments: [],
    customers: [customer],
    suppliers: [],
    counts: null,
    queue: [],
    writes: [],
    localPayments: [],
    openings: new Map(),
    dbBalances: db,
  } as never)!;

describe("القايمة: خريطة القاعدة مقابل المحسوب من المستندات", () => {
  it("الخريطة مطابقة للمحسوب ⇒ تُستخدم كاختصار (نفس الرقم)", () => {
    const v = view(new Map([["customer:c1", 1000]]));
    expect(v.map.get("customer:c1")).toBe(1000);
    expect(v.source).toBe("db");
  });

  it("الخريطة قديمة (٧٠٠ والمحسوب ١٠٠٠) ⇒ المحسوب هو الرقم", () => {
    const v = view(new Map([["customer:c1", 700]]));
    expect(v.map.get("customer:c1")).toBe(1000);
    expect(v.source).toBe("documents");
  });

  it("الخريطة ناقصة طرف ⇒ المحسوب (مايتعرضش رقم من صورة ناقصة)", () => {
    const v = view(new Map());
    expect(v.map.get("customer:c1")).toBe(1000);
    expect(v.source).toBe("documents");
  });

  it("الخريطة مطابقة لباقي الأطراف وناقصة طرف تاني ⇒ المحسوب", () => {
    const second = { id: "c2", name: "تاني", party_type: "customer" } as never;
    const v = partyBalanceMapOf({
      server: undefined,
      serverInvoices: [invoice],
      serverPayments: [],
      customers: [customer, second],
      suppliers: [],
      counts: null,
      queue: [],
      writes: [],
      localPayments: [],
      openings: new Map(),
      dbBalances: new Map([["customer:c1", 1000]]),
    } as never)!;
    expect(v.source).toBe("documents");
    expect(v.map.get("customer:c2")).toBe(0);
  });

  it("مفيش مستندات محمّلة ⇒ الرقم زي الكشف بالحرف (الافتتاحي)، مش صورة قاعدة", () => {
    const v = view(new Map([["customer:c1", 5000]]), []);
    expect(v.map.get("customer:c1")).toBe(0);
    expect(v.source).toBe("documents");
  });
});
