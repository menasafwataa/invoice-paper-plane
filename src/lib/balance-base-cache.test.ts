import { describe, expect, it } from "vitest";
import { deviceBaseBuilds, partyBalanceMapOf } from "./pending";
import type { Invoice, Party, Payment } from "./types";

/**
 * الشغل الثقيل في الأرصدة بيتعاد لما المستندات تتغيّر بس — مش لما الطابور يتغيّر.
 *
 * مينا (١٧ ديسمبر): التجميد لسه موجود بعد 1.6.88. السبب: `partyBalanceMapOf` بتبني أرصدة كل العملاء
 * من كل الفواتير والسندات (٩٣٠٠ + ٣٣٠٠ على جهازه)، والـmemo في الشاشة متعلق بالطابور كمان — فأي
 * رفض أو حفظ أو تنظيف كان بيعيد الحساب كله في كل شاشة مفتوحة.
 */
const party = (id: string): Party => ({ id, name: id, opening_balance: 0 }) as unknown as Party;
const invoice = (id: string, total: number): Invoice =>
  ({ id, party_id: "c1", invoice_type: "credit_sale", total, paid_amount: 0, created_at: "2026-12-17T10:00:00Z" }) as unknown as Invoice;

const customers = [party("c1")];
const suppliers: Party[] = [];
const serverInvoices = [invoice("i1", 500), invoice("i2", 700)];
const serverPayments: Payment[] = [];

const build = (over: { queue?: unknown[]; invoices?: Invoice[] } = {}) =>
  partyBalanceMapOf({
    server: { rows: [], withOpening: true } as never,
    serverInvoices: (over.invoices ?? serverInvoices) as Invoice[],
    serverPayments,
    customers,
    suppliers,
    counts: null,
    queue: (over.queue ?? []) as never,
    writes: [],
  });

describe("أرصدة المستندات بتتبني مرة واحدة", () => {
  it("تغيير في الطابور ما بيعيدش بناء أرصدة كل المستندات", () => {
    const before = deviceBaseBuilds();
    build();
    const afterFirst = deviceBaseBuilds();
    expect(afterFirst).toBe(before + 1);

    // نفس المصفوفات + طابور مختلف (زي ما بيحصل لما تعديل يتشال أو فاتورة تتحفظ)
    build({ queue: [{ localId: "q1", kind: "create", invoice: { party_id: "c1", invoice_type: "cash_sale", total: 100, paid_amount: 0 }, items: [], createdAt: 1, attempts: 0 }] });
    build({ queue: [] });
    expect(deviceBaseBuilds()).toBe(afterFirst);
  });

  it("لما المستندات تتغيّر فعلًا، الحساب بيتعاد", () => {
    build();
    const before = deviceBaseBuilds();
    build({ invoices: [...serverInvoices, invoice("i3", 900)] });
    expect(deviceBaseBuilds()).toBe(before + 1);
  });

  it("الرقم نفسه ما بيتغيّرش بالكاش: نفس الأرصدة قبل وبعد", () => {
    const a = build();
    const b = build();
    const key = "customer:c1";
    // 500 + 700 على العميل c1 (فاتورتين آجل). الفيكسترة كانت «نقدي مدفوع صفر» — حالة التطبيق
    // مابينتجههاش: الفاتورة النقدية بتتحفظ `paid_amount = total` (`paidForKind`)، فالحساب كان
    // بيرجّع ٠ والتست بيسقط على حالة مستحيلة (٢٤ ديسمبر ٢٠٢٦).
    expect(a.map.get(key)).toBe(1200);
    expect(b.map.get(key)).toBe(a.map.get(key));
    // وماب الأساس ما بيشاركش: التعديل على نتيجة نداء مش بيوصل للنداء اللي بعده
    b.map.set(key, 1);
    expect(build().map.get(key)).toBe(1200);
  });
});
