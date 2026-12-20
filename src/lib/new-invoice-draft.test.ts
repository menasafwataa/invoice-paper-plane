import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readInvoiceDraft, writeInvoiceDraft, clearInvoiceDraft, type InvoiceDraft } from "./invoice-draft";
import { stripComments } from "@/test/strip-comments";

/**
 * **مسودة الفاتورة الجديدة** (١٩ ديسمبر ٢٠٢٦): الحفظ التلقائي كان بيشتغل للتعديل بس
 * (`if (!edit || …) return undefined`)، فأي فاتورة جديدة — ودي ٩٩٪ من شغل المندوب — كانت تضيع
 * بالكامل مع reload أو قفل الجهاز: البنود والعميل والخصم والمدفوع.
 *
 * الاختبار بيقفل الاتنين: النص (مفيش رجوع للشرط القديم، والمفتاح للجديد)، والسلوك (مسودة بمفتاح
 * جديد بتترجع، ومفتاح نوع تاني مابيرجعش).
 */
const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

const draft = (over: Partial<InvoiceDraft> = {}): InvoiceDraft => ({
  version: 1,
  invoiceId: "new:sale",
  savedAt: Date.now(),
  items: [{ product_id: "p1", product_name: "شاي", qty: 2, price: 100, discount: 0, unit_factor: 1, total: 200 }],
  partyName: "أحمد",
  partyId: null,
  saleKind: "cash",
  purchaseKind: "cash",
  method: "cash",
  discount: 0,
  discountPct: 0,
  extras: [],
  paid: 0,
  paidSplit: [],
  notes: "ملحوظة",
  invDate: "2026-12-19",
  warehouseId: null,
  noParty: false,
  ...over,
} as InvoiceDraft);

describe("الحفظ التلقائي بيمشي على الفاتورة الجديدة", () => {
  it("مفيش شرط «تعديل بس» في مسار الحفظ", () => {
    expect(stripComments(src)).not.toContain("if (!edit || cleanSnapshot.current === null || !dirtyRef.current)");
  });

  it("مفتاح المسودة: المحفوظة بمفتاحها والجديدة بمفتاح نوعها", () => {
    // **المفتاح للجديدة موجود** (١٩ ديسمبر ٢٠٢٦): التنفيذ بقى `edit ?? newDraftKey` بعد ما الفاتورة
    // الجديدة خدت مفتاحها بنفسها — التست كان مثبّت على الصيغة القديمة `new:${type}` في نفس السطر.
    expect(src).toContain("const draftKey = edit ?? newDraftKey;");
    // المفتاح نفسه بيتولد في `newInvoiceDraftKey` (شركة + فرع + نوع)، والشاشة بتستخدمه للجديدة.
    expect(src).toContain("newInvoiceDraftKey(");
    expect(src).toContain("invoiceId: draftKey,");
  });

  it("المسودة بتتشال بعد الحفظ وبعد التجاهل — للجديدة كمان", () => {
    // المسودة بتتشال في كل مسار خروج: بعد الحفظ، بعد التجاهل، وبتجاهل النسخة المرفوضة.
    const cleared = src.split("clearInvoiceDraft(").length - 1;
    expect(cleared).toBeGreaterThanOrEqual(4);
  });

  it("مسودة فاتورة جديدة بترجع زي ما هي", () => {
    writeInvoiceDraft(draft());
    const back = readInvoiceDraft("new:sale");
    expect(back?.notes).toBe("ملحوظة");
    expect(back?.items).toHaveLength(1);
    expect(back?.items[0]?.qty).toBe(2);
    clearInvoiceDraft("new:sale");
    expect(readInvoiceDraft("new:sale")).toBeNull();
  });

  it("مسودة نوع تاني مابترجعش على النوع ده", () => {
    writeInvoiceDraft(draft({ invoiceId: "new:purchase" }));
    expect(readInvoiceDraft("new:sale")).toBeNull();
    clearInvoiceDraft("new:purchase");
  });
});
