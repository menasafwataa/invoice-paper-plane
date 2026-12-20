import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { buildLocalDb, countInvoices, pageInvoices, purchasesTotal, salesTotal, __setWasmPathOverride } from "./local-db";
import { compareNewest } from "./invoice-order";
import type { Invoice } from "./types";

/**
 * **صفحة الفواتير من القاعدة = صفحة الفواتير من المصفوفة** (٢٠ ديسمبر ٢٠٢٦).
 *
 * شاشة الفواتير بتبني ترتيبها بـ`compareNewest`: التاريخ الأحدث الأول، والفواتير اللي ليها نفس
 * الوقت بيتفرّقوا برقم المستند (الأعلى أحدث)، وأخيرًا بالمعرّف. القاعدة كانت بترتّب بالتاريخ بس،
 * فأي يوم متسجل بنفس الوقت (استيراد بيرصّ يوم كامل على ١٢:٠٠) بيطلع من القاعدة بترتيب مختلف عن
 * الشاشة — و«عرض المزيد» بيطلع صفوف مكررة أو بيسيب صفوف.
 *
 * الحارس بيبني القاعدة وبيقارن كل صفحة بترتيب الشاشة نفسه، صف بصف.
 */
__setWasmPathOverride(resolve(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm"));

const N = 620;

/** نفس اليوم مرات كتير بنفس الثانية، وأرقام مخلوطة (بعضها من غير رقم) — أسوأ حالة للترتيب. */
function invoices(): Invoice[] {
  const out: Invoice[] = [];
  for (let n = 0; n < N; n += 1) {
    const sameTime = n % 7 !== 0;
    out.push({
      id: `inv-${String(n).padStart(4, "0")}`,
      number: n % 11 === 0 ? null : `${n % 3 === 0 ? "CS" : "PR"}-${1000 + ((n * 37) % 200)}`,
      invoice_type: n % 5 === 0 ? "purchase" : n % 9 === 0 ? "sale_return" : "credit_sale",
      party_id: `c${n % 40}`,
      party_name: `عميل ${n % 40}`,
      subtotal: 100 + n,
      discount: 0,
      total: 100 + n,
      paid_amount: n % 4 === 0 ? 50 : 0,
      created_at: sameTime ? "2026-12-18T12:00:00.000Z" : `2026-12-${String(1 + (n % 17)).padStart(2, "0")}T09:00:00.000Z`,
    } as unknown as Invoice);
  }
  return out;
}

describe("صفحة الفواتير من القاعدة بنفس ترتيب الشاشة", () => {
  const rows = invoices();
  const expected = [...rows].sort(compareNewest);

  it("العدد في القاعدة = عدد الصفوف", async () => {
    const db = await buildLocalDb({ invoices: rows, invoice_items: [], customers: [], suppliers: [], payments: [], products: [] });
    expect(countInvoices(db)).toBe(N);
  });

  it("كل صفحة صف بصف زي ترتيب الشاشة (٠ · ٥٠ · ٣٠٠ · ٦٠٠)", async () => {
    const db = await buildLocalDb({ invoices: rows, invoice_items: [], customers: [], suppliers: [], payments: [], products: [] });
    for (const offset of [0, 50, 300, 600]) {
      const page = pageInvoices(db, offset, 50);
      expect(page.map((r) => r.id)).toEqual(expected.slice(offset, offset + 50).map((r) => r.id));
    }
  });

  it("الصفحات المتتابعة بتغطي كل الفواتير مرة واحدة بلا تكرار", async () => {
    const db = await buildLocalDb({ invoices: rows, invoice_items: [], customers: [], suppliers: [], payments: [], products: [] });
    const seen: string[] = [];
    for (let offset = 0; offset < N; offset += 50) seen.push(...pageInvoices(db, offset, 50).map((r) => r.id));
    expect(seen).toHaveLength(N);
    expect(new Set(seen).size).toBe(N);
    expect(seen).toEqual(expected.map((r) => r.id));
  });
});

/**
 * سطري أسفل القايمة في شاشة الفواتير: صافي البيع وسطر المشتريات.
 * الشاشة بتحسبهم بجمع الصفوف (المبيعات ناقص مرتجعاتها، والمشتريات ناقص مرتجعاتها، والاتنين
 * ما بيتجمعوش مع بعض). القاعدة لازم تطلع نفس الرقم بالقرش، وإلا السطر تحت القايمة يقول رقم
 * والقايمة تقول رقم.
 */
describe("سطري القايمة من القاعدة = سطري الشاشة", () => {
  const rows = invoices();
  const js = () => {
    let sales = 0;
    let returns = 0;
    let purchases = 0;
    let purchaseReturns = 0;
    for (const inv of rows) {
      const total = Number(inv.total) || 0;
      if (inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale") sales += total;
      else if (inv.invoice_type === "sale_return") returns += total;
      else if (inv.invoice_type === "purchase") purchases += total;
      else if (inv.invoice_type === "purchase_return") purchaseReturns += total;
    }
    return { netSales: Math.round((sales - returns) * 100) / 100, purchases: Math.round((purchases - purchaseReturns) * 100) / 100 };
  };

  it("صافي البيع وسطر المشتريات بالقرش", async () => {
    const db = await buildLocalDb({ invoices: rows, invoice_items: [], customers: [], suppliers: [], payments: [], products: [] });
    const expected = js();
    expect(Math.round(salesTotal(db) * 100) / 100).toBe(expected.netSales);
    expect(Math.round(purchasesTotal(db) * 100) / 100).toBe(expected.purchases);
  });
});
