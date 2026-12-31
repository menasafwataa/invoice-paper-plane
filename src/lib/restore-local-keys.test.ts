import { beforeEach, describe, expect, it } from "vitest";
import { restoreToDevice } from "./restore-local";
import { readOfflineEntry, resetOfflineCacheForTests } from "./offline-cache";
import { enqueueInvoice } from "./offline-queue";
import { readCompleteMark, saveCompleteMark } from "./list-completeness";

/**
 * **الاسترجاع من الشاشة: الصفوف بمفاتيحها، والجداول من الملف** (٢٥ ديسمبر ٢٠٢٦).
 *
 * المقاس على `b300` بعد vc315: القايمة «٠ سند» · `created_at` MISSING ×٤ · الكمية ٠ · فاتورة 00004
 * «مش موجودة على الجهاز». السبب: شاشة النسخة بتنادي `restoreToDevice` في `restore-local.ts`، وكانت
 * بتكتب الصفوف زي ما هي بقايمة جداول ثابتة — لا `created_at` ولا `created_by`، وأي جدول بره القايمة
 * بيتشال. الاختبار ده بيمشي على نفس الدالة اللي الشاشة بتناديها، بصفوف من الملف الحقيقي.
 */
const USER = "u-local-restore";

const file = {
  _meta: { exported_at: "2026-12-24T10:00:00.000Z" },
  invoices: [
    {
      id: "inv-4",
      number: "00004",
      invoice_type: "credit_sale",
      party_id: "c1",
      total: 400,
      paid_amount: 100,
      created_at: "2026-12-24T09:00:00.000Z",
    },
  ],
  invoice_items: [{ id: "it-1", invoice_id: "inv-4", product_id: "pr-1", qty: 2, price: 200, total: 400 }],
  /** السند ده زي `RC-00002`: بيشاور على فاتورة مش في الملف، ومفيهوش `created_at` ولا `created_by`. */
  payments: [
    {
      id: "pay-rc2",
      party_type: "customer",
      party_id: "c1",
      amount: 100,
      direction: "in",
      method: "نقدي",
      invoice_id: "f234a126-eb63-4026-8108-081e784efb49",
    },
  ],
  customers: [{ id: "c1", name: "أحمد علي" }],
  /** جدول مش في القايمة الثابتة: المطلوب إنه يتكتب زي أي جدول. */
  party_attachments: [{ id: "pa-1", party_id: "c1", name: "عقد.pdf" }],
  /** الصنف زي ما على الجهاز: الرقم المعروض ٥٧ والمخزّن ٠. */
  products: [{ id: "pr-1", name: "بطاطس", price: 10, qty: 0, qty_stored: 0, qty_shown: 57, qty_mismatch: true }],
  /** صفوف مخزون مكررة + حركة stub — زي ما على الجهاز بالحرف. */
  product_stock: [
    { id: "ps-1", product_id: "pr-1", warehouse_id: "w-1", qty: 57 },
    { id: "ps-2", product_id: "pr-1", warehouse_id: "w-1", qty: 57 },
  ],
  stock_movements: [
    { id: "m-stub", created_at: "2026-12-24T14:20:22.685Z" },
    { id: "m-1", kind: "count", product_id: "pr-1", qty: 57, created_at: "2026-12-24T14:20:22.685Z" },
  ],
};

const copy = () => JSON.parse(JSON.stringify(file));

beforeEach(() => {
  localStorage.clear();
  resetOfflineCacheForTests();
});

describe("restoreToDevice — نفس مسار الشاشة", () => {
  it("السند المستورد بياخد created_at من وقت التصدير و created_by", async () => {
    await restoreToDevice(copy(), { userId: USER });
    const rows = (await readOfflineEntry<Array<Record<string, unknown>>>("payments", USER)) ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0]!["created_at"]).toBe("2026-12-24T10:00:00.000Z");
    expect(rows[0]!["created_by"]).toBe(USER);
  });

  it("الفاتورة وبنودها بيتكتبوا، والبنود بتلاقي فاتورتها", async () => {
    await restoreToDevice(copy(), { userId: USER });
    const invoices = (await readOfflineEntry<Array<Record<string, unknown>>>("invoices", USER)) ?? [];
    const items = (await readOfflineEntry<Array<Record<string, unknown>>>("invoice_items", USER)) ?? [];
    expect(invoices).toHaveLength(1);
    expect(items.filter((i) => i["invoice_id"] === "inv-4")).toHaveLength(1);
  });

  it("أي جدول في الملف بيتكتب — حتى لو مش في القايمة الثابتة", async () => {
    const r = await restoreToDevice(copy(), { userId: USER });
    expect(r.written.map((w) => w.table)).toContain("party_attachments");
    expect(r.skipped).not.toContain("party_attachments");
    const rows = (await readOfflineEntry<Array<Record<string, unknown>>>("party_attachments", USER)) ?? [];
    expect(rows).toHaveLength(1);
  });
});

describe("علامة «القايمة كاملة» ما تقفلش القايمة على عدد قديم", () => {
  const mark = () => ({
    list: "invoices" as const,
    companyId: "co",
    branchId: null,
    dataVersion: "v",
    rows: 12,
    windowed: false,
    at: Date.now(),
  });

  it("الاسترجاع بيشيل العلامة — جهاز جديد كامل مش تحميل صفحة أولى", async () => {
    saveCompleteMark(USER, mark());
    expect(readCompleteMark(USER, "invoices")).toBeTruthy();
    await restoreToDevice(copy(), { userId: USER });
    expect(readCompleteMark(USER, "invoices")).toBeNull();
    expect(readCompleteMark(USER, "payments")).toBeNull();
  });

  it("أي كتابة في الطابور بتشيل العلامة — المستند الجديد لازم يبان", () => {
    saveCompleteMark(USER, mark());
    enqueueInvoice(
      USER,
      { invoice_type: "credit_sale", total: 400, paid_amount: 100, party_id: "c1" } as never,
      // ٣١ ديسمبر ٢٠٢٦: البنود مطلوبة (الحفظ بيرفض إجمالي بلا بنود، ٢٧ ديسمبر).
      [{ product_id: "pr-1", name: "صنف", qty: 1, price: 400, discount: 0, total: 400, unit_factor: 1 }] as never,
    );
    expect(readCompleteMark(USER, "invoices")).toBeNull();
  });
});

describe("كمية الصنف بعد الاسترجاع", () => {
  it("رقم واحد: الكمية = الرقم المعروض، ومفيش qty_shown/qty_mismatch على الصف", async () => {
    await restoreToDevice(copy(), { userId: USER });
    const rows = (await readOfflineEntry<Array<Record<string, unknown>>>("products", USER)) ?? [];
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]!["qty"])).toBe(57);
    expect(rows[0]!["qty_shown"]).toBeUndefined();
    expect(rows[0]!["qty_mismatch"]).toBeUndefined();
  });
});

describe("جداول المخزون بعد الاسترجاع", () => {
  it("صف واحد لكل (منتج، مستودع) — التكرار بيتشال", async () => {
    await restoreToDevice(copy(), { userId: USER });
    const rows = (await readOfflineEntry<Array<Record<string, unknown>>>("product_stock", USER)) ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0]!["product_id"]).toBe("pr-1");
  });

  /**
   * **الاسترجاع بيرمي نفس الصفوف اللي التصدير بيرميها** (٣١ ديسمبر ٢٠٢٦، قرار الوالد): مسند واحد
   * (`isRealMovementRow`) في الاتجاهين، والغامض (له صنف ومفيهوش نوع) بيفضل ويتعدّ لوحده.
   */
  it("الصف الفاضي بيتشال ويتقال عدده، والغامض بيفضل ويتعدّ", async () => {
    const withAmbiguous = copy();
    withAmbiguous.stock_movements = [
      { id: "m-stub", created_at: "2026-12-24T14:20:22.685Z" },
      { id: "m-1", kind: "count", product_id: "pr-1", qty: 57, created_at: "2026-12-24T14:20:22.685Z" },
      // غامض: صنف وكمية بلا نوع — ممكن يكون من بناء قديم بأعمدة متسماة غير كده.
      { id: "m-2", product_id: "pr-1", qty: 3, created_at: "2026-12-24T15:00:00.000Z" },
    ];
    const result = await restoreToDevice(withAmbiguous, { userId: USER });
    const rows = (await readOfflineEntry<Array<Record<string, unknown>>>("stock_movements", USER)) ?? [];
    const ids = rows.map((r) => String(r["id"]));
    expect(ids).not.toContain("m-stub");
    expect(ids).toContain("m-1");
    expect(ids).toContain("m-2");
    expect(result.movementsDropped).toBe(1);
    expect(result.movementsAmbiguous).toBe(1);
  });

  it("الحركة الـstub (بلا صنف/كمية/نوع) مش بتتكتب", async () => {
    await restoreToDevice(copy(), { userId: USER });
    const rows = (await readOfflineEntry<Array<Record<string, unknown>>>("stock_movements", USER)) ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0]!["id"]).toBe("m-1");
  });
});
