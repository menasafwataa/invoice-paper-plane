import { describe, expect, it, vi } from "vitest";

/**
 * **الاسترجاع ما بيعملش نسخة تانية من الشجرة** (٢٦ ديسمبر ٢٠٢٦).
 *
 * مينا: «دوست على الاسترجاع وبعد كده الموبايل وقف خالص وعمل تجميد وطلع من البرنامج». الملف ٤٣ ميجا،
 * والشاشة قالت **«٠ من ٢٣»** — يعني مات قبل أول جدول. السبب: `fillRestoreKeys` كانت بترجع `map({...})`
 * لكل صف، و`withRestoreKeys` بتعمل `map({...})` تانية فوقها. نص الـJSON + الشجرة + نسختين على موبايل
 * ٢ جيجا = OOM.
 *
 * التست بيقيس حاجتين: إن الصفوف **هي نفسها** بعد إضافة المفاتيح (مفيش نسخة)، وإن استرجاع ملف
 * ٥٤٬٢٩٨ بند + ١٠٬٨٣١ فاتورة بيكتب العدد الصح من غير ما الذاكرة تزيد زيادة كاملة.
 */

const written: Array<{ table: string; rows: number }> = [];

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async () => undefined),
    /**
     * **`removeOfflineEntry` لازم تكون في الـmock** (٢٨ ديسمبر ٢٠٢٦): `restore-local.ts` بقى بيناديها
     * (سطر ٣٢٨)، والـmock القديم ما كانش فيها فالاستيراد بيرجع `undefined` والتست يقع.
     */
    removeOfflineEntry: vi.fn(async () => undefined),
    /**
     * **`removeInvoiceDocumentsFor` كمان** (٢٨ ديسمبر ٢٠٢٦): `restore-local.ts:390` بيناديها لما
     * الملف بيحدد فواتير، والـmock ما كانش فيها فالتست وقع بـ«No export is defined on the mock».
     * بترجّع عدد المستندات اللي اتشالت — صفر هنا لأن الـmock مش بيمسك مستندات.
     */
    removeInvoiceDocumentsFor: vi.fn(async () => 0),
    /**
     * **وباقي اللي `restore-local.ts` بيستورده** (٢٨ ديسمبر ٢٠٢٦): الاسترجاع بيمسح بمجموعة بادئات
     * (`removeOfflineEntriesByPrefix`) وبيعمل كتابة مجمّعة (`writeOfflineEntriesBulk`). الـmock لازم
     * يشيل كل اللي الملف بيستورده، مش اللي التست بيلمسه بس — وإلا الاختبار يقع بأول نداء.
     */
    removeOfflineEntriesByPrefix: vi.fn(async () => 0),
    writeOfflineEntriesBulk: vi.fn(async (_u: string, entries: Record<string, unknown>) => {
      for (const [name, entry] of Object.entries(entries ?? {})) {
        const data = (entry as { data?: unknown })?.data;
        written.push({ table: name, rows: Array.isArray(data) ? data.length : 1 });
      }
      return Object.keys(entries ?? {});
    }),
    writeOfflineEntry: vi.fn(async (_u: string, _n: string, entry: { data: unknown }) => {
      const data = entry.data;
      written.push({ table: _n, rows: Array.isArray(data) ? data.length : 1 });
    }),
  };
  return {
    ...__m,
    writeOfflineEntryAnyName: async (userId: string, name: string, entry: unknown) => {
      const base = String(name).split(":")[0] ?? "";
      for (const alias of base && base !== name ? [name, base] : [name]) {
        await (__m as any).writeOfflineEntry(userId, alias, entry);
      }
    },
    readOfflineEntryAnyName: async (name: string, uid?: string | null) => {
      const base = String(name).split(":")[0] ?? "";
      const aliases = base && base !== name ? [name, base] : [name];
      let first: unknown;
      let seen = false;
      for (const alias of aliases) {
        const row = await (__m as any).readOfflineEntry(alias, uid);
        if (row === undefined) continue;
        if (!seen) { first = row; seen = true; }
        if (!(Array.isArray(row) && row.length === 0)) return row;
      }
      return seen ? first : undefined;
    },
  };
})());

const { withRestoreKeys, restoreToDevice } = await import("./restore-local");

const ITEMS = 54_298;
const INVOICES = 10_831;

const makeFile = () => ({
  _meta: { exportedAt: "2026-12-26T00:00:00.000Z", complete: true },
  invoices: Array.from({ length: INVOICES }, (_, i) => ({
    id: `inv-${i}`,
    number: String(i),
    total: 100,
    company_id: "c1",
  })),
  invoice_items: Array.from({ length: ITEMS }, (_, i) => ({
    id: `line-${i}`,
    invoice_id: `inv-${i % INVOICES}`,
    qty: 1,
    price: 10,
  })),
  // حركة موجودة عشان مسار الاشتقاق ما يشتغلش ويستهلك ذاكرة لوحده.
  stock_movements: [{ id: "m1", product_id: "p1", qty: 1 }],
});

describe("الاسترجاع: مفيش نسخة تانية من الصفوف", () => {
  it("المفاتيح بتتحط في نفس الصفوف، مش في نسخة", () => {
    const file = makeFile();
    const out = withRestoreKeys(file, "u1");

    expect(out).toBe(file);
    expect(out["invoice_items"]).toBe(file.invoice_items);
    expect((out["invoice_items"] as Array<Record<string, unknown>>)[0]).toBe(file.invoice_items[0]);
    // والمفاتيح فعلًا اتحطت.
    expect(file.invoice_items[0].created_by).toBe("u1");
    expect(file.invoice_items[0].created_at).toBe("2026-12-26T00:00:00.000Z");
    expect(file.invoices[0].created_by).toBe("u1");
  });

  it("٥٤٬٢٩٨ بند + ١٠٬٨٣١ فاتورة: الأعداد بتتكتب صح والذاكرة ما بتتضاعفش", async () => {
    written.length = 0;
    const file = makeFile();

    // **القياس بعد `gc` مش قبل GC** (٢٧ ديسمبر ٢٠٢٦): نفس الكوميت طلع ٩٫٧ ميجا على الجهاز و١٣٫٩
    // على runner الـCI لأن الـGC ما كانش اشتغل، فالتست فشل على السيرفر من غير عيب في الكود.
    // بننضّف قبل القياس وبعديه، وبناخد أقل قراءة من ٣ — أقل رقم هو الأقرب للحقيقي لأن أي قراءة
    // زيادة معناها ذاكرة ماسكة حاجات ميتة.
    const gc = (globalThis as { gc?: () => void }).gc;
    const sample = (): number => {
      gc?.();
      return process.memoryUsage().heapUsed;
    };
    const before = sample();
    const result = await restoreToDevice(file, { userId: "u1" });
    let grownMb = Infinity;
    for (let i = 0; i < 3; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      grownMb = Math.min(grownMb, (sample() - before) / (1024 * 1024));
    }
    // الرقم اللي بيتقال في التقرير.
    console.log(`restore heap delta: ${grownMb.toFixed(1)} MB`);

    expect(result.written.find((w) => w.table === "invoice_items")?.rows).toBe(ITEMS);
    expect(result.written.find((w) => w.table === "invoices")?.rows).toBe(INVOICES);
    // نسخة كاملة من ٦٥ ألف صف كانت بتزيد الذاكرة بعشرات الميجابايت. القاعدة: أقل من ١٢.
    expect(grownMb).toBeLessThan(12);
  }, 30_000);
});
