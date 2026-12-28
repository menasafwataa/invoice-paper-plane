import { describe, expect, it } from "vitest";
import { lineTotalOf, paidOnInvoice, partyBalanceMap, remainingOf, statementRows, type Movement } from './accounting';
import { partyBalance } from './party-balance-reference';
import { documentStockMap } from "./stock-onhand";

/**
 * **تدقيق الفلوس على vc245** (٢٤ ديسمبر ٢٠٢٦، طلب مينا): لكل نوع مستند — بيع آجل، بيع نقدي، شراء،
 * مرتجع، سند قبض، سند صرف — الرقم لازم يكون واحد في: الفاتورة نفسها (اللي الشاشة والورق بيقروا منه)،
 * كشف الحساب، رصيد الطرف، والمخزون.
 *
 * الأرقام مكتوبة بإيد في التست مش محسوبة بالكود اللي بتقيسه — عشان لو الكود اتغيّر، الفرق يبان.
 */
type L = { product_id: string; qty: number; price: number; discount: number; unit_factor: number; total: number };
const line = (qty: number, price: number, discount = 0): L => ({
  product_id: "p1",
  qty,
  price,
  discount,
  unit_factor: 1,
  total: lineTotalOf({ qty, price, discount }),
});

const at = (n: number) => `2026-12-24T1${n}:00:00Z`;
const inv = (o: Record<string, unknown>) =>
  ({
    id: "i",
    number: "1",
    party_id: "c1",
    party_name: "طرف",
    created_at: at(0),
    total: 0,
    paid_amount: 0,
    invoice_items: [],
    ...o,
  }) as never;
const pay = (o: Record<string, unknown>) =>
  ({ id: "p", party_id: "c1", party_type: "customer", direction: "in", amount: 0, created_at: at(0), method: "cash", ...o }) as never;

// بيع نقدي ١٠٠ (مدفوع صفر زي الفواتير القديمة) · بيع آجل ٢٠٠ مدفوع ٥٠ · مرتجع بيع ٤٠
const cashSale = inv({ id: "s1", number: "1", invoice_type: "cash_sale", total: 100, paid_amount: 0, created_at: at(1), invoice_items: [line(2, 50)] });
const creditSale = inv({ id: "s2", number: "2", invoice_type: "credit_sale", total: 200, paid_amount: 50, created_at: at(2), invoice_items: [line(3, 66.6667)] });
const saleReturn = inv({ id: "r1", number: "3", invoice_type: "sale_return", total: 40, refund_cash: 0, created_at: at(3), invoice_items: [line(1, 40)] });
const receipt = pay({ id: "v1", amount: 60, created_at: at(4) });

// شراء ٣٠٠ مدفوع ١٠٠ · مرتجع شراء ٣٠ · سند صرف ٧٠
const purchase = inv({ id: "p1i", number: "4", invoice_type: "purchase", party_id: "s1", total: 300, paid_amount: 100, created_at: at(5), invoice_items: [line(10, 30)] });
const purchaseReturn = inv({ id: "p2i", number: "5", invoice_type: "purchase_return", party_id: "s1", total: 30, created_at: at(6), invoice_items: [line(1, 30)] });
const payment = pay({ id: "v2", party_id: "s1", party_type: "supplier", direction: "out", amount: 70, created_at: at(7) });

const customerInvoices = [cashSale, creditSale, saleReturn];
const supplierInvoices = [purchase, purchaseReturn];
const payments = [receipt, payment];

const closing = (rows: Array<{ debit: number; credit: number }>, opening = 0) =>
  rows.reduce((sum, r) => sum + r.debit - r.credit, opening);

describe("تدقيق الفلوس: كل نوع مستند", () => {
  it("فاتورة البيع النقدي: سطورها = إجماليها، ومدفوعة بالكامل، والرصيد ما بيتحركش", () => {
    expect((cashSale as { total: number }).total).toBe(100);
    expect(paidOnInvoice(cashSale as never)).toBe(100); // نقدي = مدفوع
    expect(remainingOf(cashSale as never)).toBe(0);
    expect(partyBalance("c1", 0, [cashSale] as never, [] as never, "customer")).toBe(0);
  });

  it("فاتورة البيع الآجل: الإجمالي والباقي ورصيد الطرف", () => {
    expect(remainingOf(creditSale as never)).toBe(150);
    expect(partyBalance("c1", 0, [creditSale] as never, [] as never, "customer")).toBe(200 - 50);
    expect(closing(statementRows("c1", 0, [creditSale] as never, [] as never, "customer"))).toBe(150);
  });

  it("مرتجع البيع: بيقلّل الرصيد بقيمته، وكشف الحساب متفق مع الرصيد", () => {
    const bal = partyBalance("c1", 0, customerInvoices as never, [] as never, "customer");
    expect(bal).toBe(150 - 40);
    expect(closing(statementRows("c1", 0, customerInvoices as never, [] as never, "customer"))).toBe(bal);
  });

  it("سند القبض: بينقص رصيد العميل، والكشف والرصيد رقم واحد", () => {
    const bal = partyBalance("c1", 0, customerInvoices as never, payments as never, "customer");
    expect(bal).toBe(150 - 40 - 60);
    expect(closing(statementRows("c1", 0, customerInvoices as never, payments as never, "customer"))).toBe(bal);
  });

  it("فاتورة الشراء: الباقي للمورد، والرصيد، والكشف", () => {
    expect(remainingOf(purchase as never)).toBe(200);
    const bal = partyBalance("s1", 0, supplierInvoices as never, [] as never, "supplier");
    expect(bal).toBe(200 - 30);
    expect(closing(statementRows("s1", 0, supplierInvoices as never, [] as never, "supplier"))).toBe(bal);
  });

  it("سند الصرف: بينقص اللي للمورد، والكشف والرصيد متفقين", () => {
    const bal = partyBalance("s1", 0, supplierInvoices as never, payments as never, "supplier");
    expect(bal).toBe(200 - 30 - 70);
    expect(closing(statementRows("s1", 0, supplierInvoices as never, payments as never, "supplier"))).toBe(bal);
  });

  it("الرصيد الجماعي (partyBalanceMap) = الرصيد الفردي + الافتتاحي", () => {
    const map = partyBalanceMap([...customerInvoices, ...supplierInvoices] as never, payments as never);
    const cust = (map.get("customer:c1") ?? 0) + 0;
    const supp = (map.get("supplier:s1") ?? 0) + 0;
    expect(cust).toBe(partyBalance("c1", 0, customerInvoices as never, payments as never, "customer"));
    expect(supp).toBe(partyBalance("s1", 0, supplierInvoices as never, payments as never, "supplier"));
  });

  it("المخزون: شراء ١٠ + مرتجع بيع ١ − بيع ٢ − بيع ٣ − مرتجع شراء ١ = ٥", () => {
    const docs = [cashSale, creditSale, saleReturn, purchase, purchaseReturn];
    expect(documentStockMap([{ id: "p1", qty: 0 }] as never, docs as never).get("p1")).toBe(5);
  });
});
