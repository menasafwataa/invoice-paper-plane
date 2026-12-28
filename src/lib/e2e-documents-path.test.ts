import { describe, expect, it } from "vitest";
import { invoiceBalance } from './accounting';
import { partyBalance } from './party-balance-reference';
import { invoiceStockMovements, reverseStockMovements, productDeltas } from "./local-ledger";
import { paperAccountFor } from "./paper-account";
import type { Invoice, InvoiceItem, PartyType, Payment } from "./types";

/**
 * **مرور واحد كامل على مسار المستندات** (٢٠ ديسمبر ٢٠٢٦، مينا: «احنا مش عايزين نبوظ حاجة نصلح
 * حاجة، عايزين يكون المسار مظبوط كله على بعضه»).
 *
 * كل خطوة ليها رقم متوقع ورقم فعلي، وبنفس الدوال اللي الشاشة والورق بيستخدموها: رصيد الطرف
 * (`partyBalance`)، بلوك حساب الورق (`paperAccountFor`)، وحركات المخزون (`invoiceStockMovements`
 * و`reverseStockMovements`). في الآخر: كل صنف وكل طرف بيرجع للي كان عليه قبل التجربة.
 *
 * المصفوفة اللي بيتغطيها:
 *   فاتورة بيع: مخزون ينقص · العميل عليه يزيد      |  مرتجع بيع: مخزون يزيد · العميل عليه ينقص
 *   فاتورة شراء: مخزون يزيد · المورد علينا يزيد    |  مرتجع شراء: مخزون ينقص · المورد علينا ينقص
 *   سند قبض: العميل عليه ينقص                      |  سند دفع: المورد علينا ينقص
 *   حذف مستند: مخزون وحساب يرجعوا لأصلهم
 */

const table: Array<{ step: string; expected: string; actual: string; diff: string }> = [];
const money = (n: number) => Math.round(n * 100) / 100;

function check(step: string, expected: number, actual: number) {
  const e = money(expected);
  const a = money(actual);
  table.push({ step, expected: String(e), actual: String(a), diff: String(money(a - e)) });
  expect(a, step).toBe(e);
}

const itemsOf = (lines: Array<[string, number, number]>): InvoiceItem[] =>
  lines.map(([product, qty, price], i) => ({
    id: `l-${i}`,
    invoice_id: "",
    product_id: product,
    qty,
    price,
    total: money(qty * price),
    unit: "قطعة",
    unit_factor: 1,
  })) as unknown as InvoiceItem[];

const inv = (over: Partial<Invoice> & { id: string; invoice_type: Invoice["invoice_type"] }): Invoice =>
  ({
    number: over.id,
    party_id: null,
    party_name: null,
    subtotal: 0,
    discount: 0,
    extra_total: 0,
    total: 0,
    paid_amount: 0,
    created_at: "2026-12-20T10:00:00.000Z",
    invoice_items: [],
    ...over,
  }) as unknown as Invoice;

describe("مرور كامل: الفاتورة والسند والمرتجع والمخزون", () => {
  it("كل خطوة برقم متوقع ورقم فعلي، وفي الآخر مفيش فرق", () => {
    // ---- الجهاز قبل التجربة ----
    const stock = new Map<string, number>([["p1", 100], ["p2", 50]]);
    const customerOpening = 1000;
    const supplierOpening = 200;
    let invoices: Invoice[] = [];
    let payments: Payment[] = [];

    const applyMovements = (movs: ReturnType<typeof invoiceStockMovements>) => {
      for (const [id, delta] of productDeltas(movs)) stock.set(id, money((stock.get(id) ?? 0) + delta));
    };
    const balanceOf = (type: PartyType, id: string, opening: number) =>
      partyBalance(id, opening, invoices, payments, type);

    // ١+٢+٣: فاتورة بيع آجل ببندين، عميل عنده رصيد سابق
    const saleItems = itemsOf([["p1", 3, 100], ["p2", 2, 200]]);
    const sale = inv({ id: "CS-9001", invoice_type: "credit_sale", party_id: "c1", party_name: "محمود", total: 700, invoice_items: saleItems });
    invoices = [sale];
    applyMovements(invoiceStockMovements(sale, saleItems));
    check("٣ · رصيد العميل بعد فاتورة ٧٠٠ (كان ١٠٠٠)", 1700, balanceOf("customer", "c1", customerOpening));
    check("١٠ · مخزون p1 بعد بيع ٣ (كان ١٠٠)", 97, stock.get("p1") ?? 0);
    check("١٠ · مخزون p2 بعد بيع ٢ (كان ٥٠)", 48, stock.get("p2") ?? 0);

    // ٤: بلوك الورق
    const paper = paperAccountFor({ invoice: sale, partyType: "customer", openingBalance: customerOpening, invoices: [sale], payments: [] })!;
    check("٤ · الورق: الحساب السابق", 1000, paper.previous);
    check("٤ · الورق: الحساب الحالي", 1700, paper.current);
    check("٤ · الورق: الباقي", 700, paper.remaining);

    // ٦: تعديل بند — p1 من ٣ لـ٥ (الإجمالي ٧٠٠ → ٩٠٠)، المخزون بالفرق بس
    const editedItems = itemsOf([["p1", 5, 100], ["p2", 2, 200]]);
    const before = sale;
    const after = { ...sale, total: 900, invoice_items: editedItems } as Invoice;
    applyMovements(reverseStockMovements(invoiceStockMovements(before, before.invoice_items ?? [])));
    applyMovements(invoiceStockMovements(after, editedItems));
    invoices = [after];
    check("١١ · مخزون p1 بعد التعديل (الفرق ٢ بس، كان ٩٧)", 95, stock.get("p1") ?? 0);
    check("١١ · مخزون p2 ما اتغيّرش", 48, stock.get("p2") ?? 0);
    check("٦ · رصيد العميل بعد التعديل لـ٩٠٠", 1900, balanceOf("customer", "c1", customerOpening));

    // ٧: سند قبض ٥٠٠
    const receipt = { id: "pay-1", party_id: "c1", party_type: "customer", direction: "in", amount: 500, method: "نقدي", paid_at: "2026-12-20T12:00:00.000Z" } as unknown as Payment;
    payments = [receipt];
    check("٧ · رصيد العميل بعد سند قبض ٥٠٠", 1400, balanceOf("customer", "c1", customerOpening));

    // ٨+١٢: مرتجع بيع بند واحد (p1 × ١، ١٠٠) — الأصل ما بيتغيّرش
    const returnItems = itemsOf([["p1", 1, 100]]);
    const saleReturn = inv({ id: "SR-9002", invoice_type: "sale_return", party_id: "c1", total: 100, invoice_items: returnItems });
    invoices = [after, saleReturn];
    applyMovements(invoiceStockMovements(saleReturn, returnItems));
    check("٨ · رصيد العميل بعد مرتجع ١٠٠", 1300, balanceOf("customer", "c1", customerOpening));
    check("١٢ · مخزون p1 بعد المرتجع (كان ٩٥)", 96, stock.get("p1") ?? 0);
    check("٨ · الفاتورة الأصلية ما اتعدلتش", 900, Number(invoices[0]!.total));

    // ١٠ (شراء): فاتورة شراء بند (p2 × ٤، ٢٠٠) للمورد
    const buyItems = itemsOf([["p2", 4, 50]]);
    const purchase = inv({ id: "PU-9003", invoice_type: "purchase", party_id: "s1", total: 200, invoice_items: buyItems });
    invoices = [after, saleReturn, purchase];
    applyMovements(invoiceStockMovements(purchase, buyItems));
    check("١٠ · مخزون p2 بعد شراء ٤ (كان ٤٨)", 52, stock.get("p2") ?? 0);
    check("١٠ · المورد علينا بعد فاتورة ٢٠٠ (كان ٢٠٠)", 400, balanceOf("supplier", "s1", supplierOpening));

    // مرتجع شراء ٥٠: مخزون ينقص، المورد علينا ينقص
    const buyReturnItems = itemsOf([["p2", 1, 50]]);
    const purchaseReturn = inv({ id: "PR-9004", invoice_type: "purchase_return", party_id: "s1", total: 50, invoice_items: buyReturnItems });
    invoices = [...invoices, purchaseReturn];
    applyMovements(invoiceStockMovements(purchaseReturn, buyReturnItems));
    check("مرتجع شراء · مخزون p2 (كان ٥٢)", 51, stock.get("p2") ?? 0);
    check("مرتجع شراء · المورد علينا (كان ٤٠٠)", 350, balanceOf("supplier", "s1", supplierOpening));

    // سند دفع للمورد ١٠٠
    const payout = { id: "pay-2", party_id: "s1", party_type: "supplier", direction: "out", amount: 100, method: "نقدي", paid_at: "2026-12-20T13:00:00.000Z" } as unknown as Payment;
    payments = [receipt, payout];
    check("سند دفع · المورد علينا (كان ٣٥٠)", 250, balanceOf("supplier", "s1", supplierOpening));

    // ٩+١٣+١٤: الحذف بالترتيب — المرتجع الأول وبعده الفاتورة، والمخزون يرجع
    const deleteOne = (doc: Invoice) => {
      applyMovements(reverseStockMovements(invoiceStockMovements(doc, doc.invoice_items ?? [])));
      invoices = invoices.filter((i) => i.id !== doc.id);
    };
    deleteOne(saleReturn);
    check("١٤ · مخزون p1 بعد حذف المرتجع (كان ٩٦)", 95, stock.get("p1") ?? 0);
    deleteOne(purchaseReturn);
    check("حذف مرتجع الشراء · مخزون p2 (كان ٥١)", 52, stock.get("p2") ?? 0);
    deleteOne(purchase);
    check("حذف فاتورة الشراء · مخزون p2 (كان ٥٢)", 48, stock.get("p2") ?? 0);
    deleteOne(after);
    check("١٣ · حذف فاتورة البيع · مخزون p1 (كان ٩٥)", 100, stock.get("p1") ?? 0);

    // ١٥+١٦: كل حاجة رجعت لأصلها
    check("١٥ · مخزون p1 = اللي كان قبل التجربة", 100, stock.get("p1") ?? 0);
    check("١٥ · مخزون p2 = اللي كان قبل التجربة", 50, stock.get("p2") ?? 0);
    check("١٥ · حساب العميل = الافتتاحي − السند", 500, balanceOf("customer", "c1", customerOpening));
    check("١٥ · حساب المورد = الافتتاحي − السند", 100, balanceOf("supplier", "s1", supplierOpening));

    // ١٦: نفس الرقم من مسار تاني (بلوك الفاتورة) = بلوك الورق
    const oneSale = inv({ id: "CS-9100", invoice_type: "credit_sale", party_id: "c1", total: 300, invoice_items: itemsOf([["p1", 1, 300]]) });
    const viaPaper = paperAccountFor({ invoice: oneSale, partyType: "customer", openingBalance: 500, invoices: [oneSale], payments: [] })!;
    const viaInvoice = invoiceBalance(oneSale, 500, [oneSale], [], "customer");
    check("١٦ · الورق = كارت الفاتورة (الحالي)", viaInvoice.current, viaPaper.current);
    check("١٦ · الورق = كارت الفاتورة (الباقي)", viaInvoice.remaining, viaPaper.remaining);

    // الجدول للتقرير
    console.log("\n| الخطوة | المتوقع | الفعلي | الفرق |\n|---|---|---|---|");
    for (const r of table) console.log(`| ${r.step} | ${r.expected} | ${r.actual} | ${r.diff} |`);
  });
});
