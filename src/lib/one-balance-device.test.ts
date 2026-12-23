import { describe, expect, it } from "vitest";
import { partyBalanceMapOf } from "./pending";

/**
 * **فاتورة واحدة = رقم واحد في القايمة والرئيسية والكشف** (٢٤ ديسمبر ٢٠٢٦، ٣١٤).
 *
 * الفاتورة اللي بتتحفظ على الجهاز بتتكتب في الميرور **وفي الطابور** كمان. الخريطة كانت بتجمع
 * الاتنين، فعميل عنده فاتورة آجل واحدة ٣٠ كان بيبان عليه **٦٠** في قايمة العملاء، والكشف يقول ٣٠.
 * الحارس ده بيثبّت القاعدة: المستند الواحد بيتحسب مرة، بالمعرّف أو برقم المستند.
 */
const party = { id: "c1", name: "عميل", opening_balance: 0 } as never;
const inv = {
  id: "inv-1",
  number: "00001",
  invoice_type: "credit_sale",
  party_id: "c1",
  party_name: "عميل",
  total: 30,
  paid_amount: 0,
  created_at: "2026-12-24T09:00:00.000Z",
  invoice_items: [],
} as never;
const queued = (id: string, number: string) =>
  ({ localId: id, invoice: { ...(inv as object), id, number }, items: [], createdAt: Date.parse("2026-12-24T09:00:00.000Z") }) as never;

const balance = (serverInvoices: unknown[], queue: unknown[], localPayments: unknown[] = []) =>
  partyBalanceMapOf({
    server: { rows: [] } as never,
    serverInvoices,
    serverPayments: [],
    customers: [party],
    suppliers: [],
    counts: null,
    queue,
    writes: [],
    localPayments,
  } as never).map.get("customer:c1");

describe("رقم واحد للعميل على الجهاز", () => {
  it("فاتورة آجل ٣٠ محفوظة على الجهاز وفي الطابور بنفس المعرّف = ٣٠ مش ٦٠", () => {
    expect(balance([inv], [queued("inv-1", "00001")])).toBe(30);
  });
  it("نفس المستند بمعرّف محلي ورقم واحد = ٣٠", () => {
    expect(balance([inv], [queued("local-9", "00001")])).toBe(30);
  });
  it("فاتورة لسه في الطابور لوحدها = ٣٠ (الرئيسية مش صفر)", () => {
    expect(balance([], [queued("inv-1", "00001")])).toBe(30);
  });
  it("بيع نقدي مكتوب مدفوع صفر بيتحسب مدفوع بالكامل", () => {
    const cash = { ...(inv as object), id: "inv-2", number: "00002", invoice_type: "cash_sale", total: 30, paid_amount: 0 } as never;
    expect(balance([cash], [])).toBe(0);
  });
});
