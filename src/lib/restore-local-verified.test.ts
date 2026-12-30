import { beforeEach, describe, expect, it } from "vitest";
import { DEVICE_COPIES } from "./backup";
import { restoreToDevice } from "./restore-local";
import { readOfflineEntry } from "./offline-cache";

/**
 * الاسترجاع المحلي بالكامل: الملف بيرجع على قاعدة الجهاز، من غير سيرفر، والتقرير الرقمي هو الحكم.
 *
 * البرنامج رايح يبقى محلي بالكامل، فالنسخة الاحتياطية هي التأمين الوحيد — واسترجاع معلّق على السيرفر
 * معناه إن التأمين نفسه بيقف في اليوم اللي السيرفر فيه مش موجود. الاختبار ده بيشغّل استرجاع حقيقي على
 * مساحة نضيفة (تخزين فاضي) وبيقارن أعداد الصفوف ومجاميع الفلوس قبل وبعد.
 */

/** نسخة كاملة زي ما البرنامج بيصدّرها: كل جدول ليه مكان على الجهاز موجود، حتى لو فاضي. */
const empty = () => Object.fromEntries(Object.keys(DEVICE_COPIES).map((table) => [table, [] as unknown[]]));

const file = {
  _meta: { exported_at: "2026-12-16T10:00:00Z", version: 2, complete: true },
  ...empty(),
  products: [
    { id: "p1", name: "بطاطس", qty: 10, cost_price: 5 },
    { id: "p2", name: "جزر", qty: 4, cost_price: 2.5 },
  ],
  customers: [{ id: "c1", name: "أ" }],
  suppliers: [{ id: "s1", name: "م" }],
  invoices: [
    { id: "i1", total: 100, paid_amount: 100 },
    { id: "i2", total: "250.5", paid_amount: 0 },
  ],
  invoice_items: [
    { id: "it1", total: 100 },
    { id: "it2", total: 250.5 },
  ],
  payments: [{ id: "pay1", amount: 75 }],
  expenses: [{ id: "e1", amount: 20 }],
  stock_movements: [
    { id: "m1", product_id: "p1", delta: 10 },
    { id: "m2", product_id: "p1", delta: -4 },
  ],
  product_categories: [{ id: "cat1", name: "خضار" }],
  app_settings: [{ id: "s", store_name: "المندوب" }],
};

beforeEach(() => localStorage.clear());

describe("استرجاع محلي على مساحة نضيفة", () => {
  it("بيرجّع تقرير مطابق: نفس الأعداد ونفس مجاميع الفلوس", async () => {
    const r = await restoreToDevice(file, { userId: "u-clean", now: 1_700_000_000_000 });
    expect(r.missing).toEqual([]);
    expect(r.verified).toBe(true);
    expect(r.diffs).toEqual([]);
    expect(r.fileNumbers.rows["invoices"]).toBe(2);
    expect(r.fileNumbers.money["invoices.total"]).toBe(350.5);
    expect(r.deviceNumbers.money["invoices.total"]).toBe(350.5);
    expect(r.fileNumbers.money["stock_movements.delta"]).toBe(6);
    expect(r.deviceNumbers.money["stock_movements.delta"]).toBe(6);
  });

  it("البيانات فعلاً على الجهاز — بتتقرا تاني من المخزن بعد الاسترجاع", async () => {
    await restoreToDevice(file, { userId: "u-clean", now: 1 });
    const products = await readOfflineEntry<Array<{ id: string }>>("products", "u-clean");
    expect(products).toHaveLength(2);
    const movements = await readOfflineEntry<unknown[]>("stock_movements", "u-clean");
    expect(movements).toHaveLength(2);
    const items = await readOfflineEntry<unknown[]>("invoice_items", "u-clean");
    expect(items).toHaveLength(2);
    const settings = await readOfflineEntry<{ store_name?: string }>("settings", "u-clean");
    expect(settings?.store_name).toBe("المندوب");
  });

  it("ملف ناقص جدول: الجدول بيتسمّى «مش في الملف»، والخسارة لوحدها هي اللي تمنع «كامل»", async () => {
    /**
     * **«مش في الملف» ≠ «ضاع»** (٣٠ ديسمبر ٢٠٢٦، قرار مينا): الجهاز نضيف والملف مش شايل `payments` —
     * مفيش حاجة من الملف ضاعت، بس مينا لازم يعرف إن نسخته ناقصة قبل ما يبني عليها. الحارس القديم
     * كان بيطلب `missing` فيها `payments` و`complete:false`، والكود ما كانش بيعرف يفرّق بين الحالتين
     * (على جهاز نضيف كان ممكن يقول «كامل» لملف ناقص).
     */
    const { payments: _drop, ...partial } = file;
    const r = await restoreToDevice(partial, { userId: "u-clean", now: 1 });
    expect(r.absentFromFile).toContain("payments");
    expect(r.missing).not.toContain("payments");
    expect(r.complete).toBe(true);
  });

  it("الاسترجاع مرتين بيدي نفس الأرقام (مش بيضاعف)", async () => {
    const first = await restoreToDevice(file, { userId: "u-clean", now: 1 });
    const second = await restoreToDevice(file, { userId: "u-clean", now: 2 });
    expect(second.fileNumbers).toEqual(first.fileNumbers);
    expect(second.deviceNumbers).toEqual(first.deviceNumbers);
    expect(second.verified).toBe(true);
  });

  it("بيقول الجداول اللي مالهاش مكان على الجهاز بالاسم، مش بيسيبها تختفي", async () => {
    const r = await restoreToDevice({ ...file, company_members: [{ id: "cm1" }] }, { userId: "u-clean", now: 1 });
    /**
     * **`company_members` بقى ليه مكان على الجهاز** (٣٠ ديسمبر ٢٠٢٦): الصف بيتكتب في مرآته بدل ما
     * يتخطى، فمساره في `skipped` بقى قديم. الشرط زي ما هو: الجدول ما يختفيش في صمت — لازم يبان
     * إما في اللي اتكتب (`written`) أو في `skipped`.
     */
    const named = r.skipped.includes("company_members") || r.written.some((w) => w.table === "company_members");
    expect(named, "company_members اختفى من التقرير").toBe(true);
  });
});
