import { describe, expect, it } from "vitest";
import { statementDisplayOrder, statementRows, type StatementRow } from "./accounting";
import type { Invoice, Payment, Party } from "./types";

const day = (d: string, h = 10) => `2026-${d}T${String(h).padStart(2, "0")}:00:00.000Z`;

function inv(id: string, number: string, created_at: string, total: number): Invoice {
  return { id, number, invoice_type: "credit_sale", party_id: "p1", party_name: "عميل", total, paid_amount: 0, created_at } as unknown as Invoice;
}

describe("كشف الحساب: الأحدث فوق والأقدم تحت", () => {
  const invoices = [
    inv("i1", "1001", day("01-05"), 100),
    inv("i2", "1002", day("02-07"), 200),
    inv("i3", "1003", day("03-09"), 300),
  ];
  const payments = [
    { id: "pay1", party_id: "p1", party_type: "customer", direction: "in", amount: 50, created_at: day("02-08", 12), method: "نقدي" } as unknown as Payment,
  ];
  const party = { id: "p1", name: "عميل", opening_balance: 1000 } as unknown as Party;

  it("الترتيب على الشاشة تنازلي بالتاريخ", () => {
    const rows = statementRows(party.id, Number(party.opening_balance), invoices, payments, "customer");
    const shown = statementDisplayOrder(rows);
    const dated = shown.filter((r) => r.date);
    const dates = dated.map((r) => new Date(r.date).getTime());
    expect(dates).toEqual([...dates].sort((a, b) => b - a));
    expect(dated[0]!.label).toContain("1003");
    expect(dated[dated.length - 1]!.label).toContain("1001");
  });

  it("الرصيد الجاري بيفضل مربوط بالحركة نفسها، مش بالترتيب", () => {
    const rows = statementRows(party.id, Number(party.opening_balance), invoices, payments, "customer");
    const byInvoice = new Map(rows.filter((r) => r.invoiceId).map((r) => [r.invoiceId!, r.balance]));
    expect(byInvoice.get("i1")).toBe(1100);
    expect(byInvoice.get("i2")).toBe(1300);
    expect(byInvoice.get("i3")).toBe(1550);
    const shown = statementDisplayOrder(rows);
    for (const r of shown) if (r.invoiceId) expect(r.balance).toBe(byInvoice.get(r.invoiceId));
  });

  it("الرصيد الافتتاحي آخر سطر في العرض", () => {
    const rows = statementRows(party.id, Number(party.opening_balance), invoices, payments, "customer");
    const shown = statementDisplayOrder(rows);
    const opening = shown.find((r) => r.label === "رصيد افتتاحي");
    expect(opening).toBeTruthy();
    expect(shown[shown.length - 1]).toBe(opening);
    expect(opening!.balance).toBe(1000);
  });

  it("الختام زي ما هو بعد الترتيب", () => {
    const rows = statementRows(party.id, Number(party.opening_balance), invoices, payments, "customer");
    const closing = [...rows].reverse().find((r) => !(r as { info?: boolean }).info)!;
    expect(closing.balance).toBe(1550);
    expect(statementDisplayOrder(rows)[0]!.balance).toBe(1550);
  });

  it("سطور الملاحظات (شيك تحت التحصيل) بتفضل تحت", () => {
    const rows: StatementRow[] = [
      { date: day("01-01"), label: "أ", debit: 10, credit: 0, balance: 10 },
      { date: day("02-01"), label: "ب", debit: 10, credit: 0, balance: 20 },
      { date: "", label: "شيك تحت التحصيل", debit: 0, credit: 0, balance: 0, info: true },
    ];
    const shown = statementDisplayOrder(rows);
    expect(shown.map((r) => r.label)).toEqual(["ب", "أ", "شيك تحت التحصيل"]);
  });
});

describe("newestFirst على القوايم اللي كانت بترجع بترتيب التخزين", () => {
  it("بتقلب على الأحدث، وما بتغيّرش المصفوفة الأصلية", async () => {
    const { newestFirst } = await import("./invoice-order");
    const rows = [
      { id: "a", created_at: "2026-01-01T00:00:00Z" },
      { id: "b", created_at: "2026-03-01T00:00:00Z" },
      { id: "c", created_at: "2026-02-01T00:00:00Z" },
    ];
    expect(newestFirst(rows).map((r) => r.id)).toEqual(["b", "c", "a"]);
    expect(rows.map((r) => r.id)).toEqual(["a", "b", "c"]);
  });
});
