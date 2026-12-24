import { describe, expect, it } from "vitest";
import { applySavedStockAfterCounts } from "./stock-onhand";
import { beforeCutover } from "./stock-cutover";
import type { Invoice, Product } from "./types";

/**
 * **السقف الزمني: أرقام التاريخ ما بتتحرك** (٢٤ ديسمبر ٢٠٢٦).
 *
 * المستندات الأقدم من السقف بتتحسب وقت العرض زي الأول بالحرف. المستندات الأحدث بقت جوّه الرقم
 * المخزّن، فما بتتحسبش تاني. الاختبار ده بيطبع الجدول اللي بيتسلّم: نفس الرقم قبل السقف وبعده.
 */
const OP = 20;
const CUT = Date.parse("2026-12-24T12:00:00.000Z");
const product = (qty: number) =>
  ({ id: "p1", name: "صنف", qty, unit: "قطعة", cost_price: 25, sale_price: 30, created_at: "2026-12-01T08:00:00.000Z" }) as unknown as Product;
const doc = (id: string, type: string, qty: number, at: string): Invoice =>
  ({
    id, number: id, invoice_type: type, party_id: null, total: 0, paid_amount: 0, created_at: at,
    invoice_items: [{ product_id: "p1", qty, unit_factor: 1, price: 30, total: qty * 30 }],
  }) as unknown as Invoice;

const OLD_SALE = doc("old-sale", "cash_sale", 2, "2026-12-10T09:00:00.000Z");
const NEW_SALE = doc("new-sale", "cash_sale", 2, "2026-12-24T13:00:00.000Z");

const shown = (storedQty: number, docs: Invoice[]) =>
  applySavedStockAfterCounts([product(storedQty)], docs.filter((d) => beforeCutover(d.created_at, CUT)), new Map(), new Set())[0]!.qty;

describe("السقف: التاريخ ما بيتغيّرش", () => {
  it("الجدول", () => {
    const rows = [
      { الحالة: "صنف ٢٠ + فاتورة قديمة بيع ٢ (قبل السقف)", المخزّن: OP, ظاهر_قبل: shown(OP, [OLD_SALE]), ظاهر_بعد: shown(OP, [OLD_SALE]) },
      { الحالة: "بعد بيع جديد ٢ (بعد السقف): المخزّن بقى ١٨", المخزّن: 18, ظاهر_قبل: shown(18, [OLD_SALE, NEW_SALE]), ظاهر_بعد: shown(18, [OLD_SALE, NEW_SALE]) },
      { الحالة: "بعد شراء جديد ١٠: المخزّن ٢٨", المخزّن: 28, ظاهر_قبل: shown(28, [OLD_SALE, NEW_SALE]), ظاهر_بعد: shown(28, [OLD_SALE, NEW_SALE]) },
    ];
    for (const r of rows) console.log(`| ${r.الحالة} | مخزّن ${r.المخزّن} | ظاهر ${r.ظاهر_قبل} | ظاهر ${r.ظاهر_بعد} |`);
    expect(rows.map((r) => r.ظاهر_قبل)).toEqual([18, 16, 26]);
  });

  it("المستند القديم بيتحسب مرة واحدة (وقت العرض) والمستند الجديد مرة واحدة (جوّه المخزّن)", () => {
    // القديم: ٢٠ − ٢ = ١٨. الجديد زوّد المخزّن لـ١٨ فبقى ١٨ − ٢ = ١٦ (مش ١٤).
    expect(shown(18, [OLD_SALE, NEW_SALE])).toBe(16);
    expect(shown(20, [OLD_SALE, NEW_SALE])).toBe(18);
  });
});
