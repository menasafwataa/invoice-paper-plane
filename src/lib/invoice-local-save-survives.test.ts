import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **الفاتورة المحلية تعيش: بعد الحفظ، وبعد ريلود، وبعد دقيقتين** (٢٩ ديسمبر ٢٠٢٦).
 *
 * المقاس على ١.٩.٤٤٦ (مراجع الصلاحيات): فاتورة نقدي ٧٠٠ باسم عميل جديد اتحفظت، ظهرت في القايمة بعد
 * ريلود (`L-CS-16732`، العدد ٢١٬٥٠٩)، وبعد دقيقتين وريلود تاني **اختفت** — العدد فضل زي ما هو،
 * والكاش فيه ١٦٧٣١ ومفيش ١٦٧٣٢، ولينك التعديل بيقول «الفاتورة مش موجودة على الجهاز».
 *
 * ومن نسخة مينا الاحتياطية (٢٨ ديسمبر): ٧٧ من ٢٣٧ فاتورة ديسمبر **بلا بنود**، كلها أرقام محلية
 * `L-CS-…` و`stock_applied = false` — يعني الرأس بيتحفظ والبنود بتضيع في نفس المسار.
 *
 * التست ده بيمشي على المسار الحقيقي بالحرف (الطابور → نسخة الجهاز → القراءة) على حجم بيانات مينا،
 * وبيسأل تلات أسئلة بعد كل خطوة: الفاتورة في القايمة؟ بنودها على الجهاز؟ ورأسها زي ما اتحفظ؟
 */

vi.mock("./scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./scope")>()),
  cacheScope: () => "company-1",
}));

const UID = "u-local-save";

vi.mock("./auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./auth-session")>()),
  storedUserId: () => UID,
  currentUserId: async () => UID,
  lastUserId: async () => UID,
}));

vi.mock("./local-only", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./local-only")>()),
  isLocalOnly: () => true,
  mayPush: () => false,
}));

const HISTORY = 10_000;

const day = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString();

const historyRow = (i: number) => ({
  id: `inv-${i}`,
  number: String(10_000 + i),
  invoice_type: "credit_sale",
  party_id: "c1",
  party_name: "عميل",
  subtotal: 100,
  total: 100,
  paid_amount: 0,
  created_at: day(i),
  invoice_items: [{ id: `l-${i}`, invoice_id: `inv-${i}`, product_id: "p1", product_name: "صنف", unit: "قطعة", qty: 1, price: 100, total: 100 }],
});

const NEW_ID = "b3000f49-0000-4000-8000-000000000001";
const NEW_LINES = [
  { id: "nl-1", product_id: "p1", product_name: "صنف أول", unit: "قطعة", qty: 2, price: 200, total: 400 },
  { id: "nl-2", product_id: "p2", product_name: "صنف تاني", unit: "قطعة", qty: 1, price: 300, total: 300 },
];

const newInvoice = () => ({
  id: NEW_ID,
  number: "L-CS-16732",
  invoice_type: "cash_sale" as const,
  party_id: null,
  party_name: "عميل جديد",
  subtotal: 700,
  discount: 0,
  total: 700,
  paid_amount: 700,
  created_at: "2026-12-29T15:00:00.000Z",
});

/** الريلود: كل اللي في الرام يروح، واللي على الجهاز يفضل. */
async function reload(): Promise<void> {
  const offline = await import("./offline-cache");
  const data = await import("./data");
  offline.resetOfflineCacheForTests();
  offline.forgetInvoiceDocuments();
  data.forgetInvoicesForScreenMemo();
}

async function seedHistory(): Promise<void> {
  const { writeOfflineEntriesBulk } = await import("./offline-cache");
  const entries: Record<string, { data: unknown; savedAt: number }> = {};
  const rows: unknown[] = [];
  for (let i = 0; i < HISTORY; i += 1) {
    const row = historyRow(i);
    rows.push(row);
    entries[`invoice:${row.id}`] = { data: row, savedAt: 1_700_000_000_000 + i };
  }
  await writeOfflineEntriesBulk(UID, entries, { allowShrink: true });
  await import("./offline-cache").then((m) => m.writeOfflineEntry(UID, "invoices", { data: rows, savedAt: 1_700_000_000_000 } as never));
}

async function findInList(): Promise<{ found: boolean; count: number }> {
  const { invoicesForScreen } = await import("./data");
  const rows = await invoicesForScreen(UID);
  return { found: rows.some((r) => r.id === NEW_ID), count: rows.length };
}

async function docOf(id: string): Promise<{ total?: number; lines?: number } | null> {
  const { readOfflineEntry } = await import("./offline-cache");
  const doc = (await readOfflineEntry<{ total?: number; invoice_items?: unknown[] }>(`invoice:${id}`, UID)) as
    | { total?: number; invoice_items?: unknown[] }
    | undefined;
  if (!doc) return null;
  return { total: Number(doc.total) || 0, lines: Array.isArray(doc.invoice_items) ? doc.invoice_items.length : 0 };
}

describe("الفاتورة المحلية على حجم بيانات مينا", () => {
  beforeEach(async () => {
    const { resetOfflineCacheForTests, clearOfflineMirror } = await import("./offline-cache");
    resetOfflineCacheForTests();
    clearOfflineMirror(UID);
    await import("./offline-cache").then((m) => m.settleMirrorWipe());
    try {
      localStorage.clear();
    } catch {
      /* التخزين مقفول في التست */
    }
  }, 120_000);

  it("الحفظ → القايمة والبنود → ريلود → ريلود تاني بعد دقيقتين", async () => {
    // البذر هنا مش في `beforeEach`: ١٠ آلاف مستند لكل تست كانت بتخلّي التست التاني يعدّي وقته.
    await seedHistory();
    await reload();
    const { enqueueInvoice } = await import("./offline-queue");
    const { applyQueuedLocally } = await import("./local-queue-compact");

    const before = await findInList();
    expect(before.count).toBe(HISTORY);

    const entry = enqueueInvoice(UID, newInvoice() as never, NEW_LINES as never);
    const applied = await applyQueuedLocally(UID, entry.localId);
    expect(applied).toBe(true);

    // ١) بعد الحفظ فورًا
    const afterSave = await findInList();
    expect(afterSave.found).toBe(true);
    expect(await docOf(NEW_ID)).toEqual({ total: 700, lines: 2 });

    // ٢) بعد ريلود
    await reload();
    const afterReload = await findInList();
    expect(afterReload.found).toBe(true);
    expect(await docOf(NEW_ID)).toEqual({ total: 700, lines: 2 });

    // ٣) بعد دقيقتين: رد سيرفر ناقص (مش فيه الفاتورة المحلية) بيكتب فوق نسخة الجهاز
    const { QueryClient } = await import("@tanstack/react-query");
    const { flushOfflineCache } = await import("./offline-cache");
    const qc = new QueryClient();
    const serverRows = Array.from({ length: HISTORY }, (_, i) => historyRow(i));
    qc.setQueryData(["invoices", "company-1"], serverRows);
    qc.setQueryData(["invoice", NEW_ID], { ...newInvoice(), invoice_items: [] });
    await flushOfflineCache(qc, UID);

    await reload();
    const afterMinutes = await findInList();
    expect(afterMinutes.found).toBe(true);
    expect(await docOf(NEW_ID)).toEqual({ total: 700, lines: 2 });
  }, 180_000);

  it("تعديل الفاتورة ما بيلمسش الإجمالي — ولا يرفض الحفظ", async () => {
    const { enqueueInvoice, enqueueInvoiceUpdate, readQueue } = await import("./offline-queue");
    const created = enqueueInvoice(
      UID,
      { ...newInvoice(), id: "keep-header", subtotal: 865, total: 865, paid_amount: 0 } as never,
      [{ id: "k1", product_id: "p1", product_name: "بند", unit: "قطعة", qty: 1, price: 865, total: 865 }] as never,
      Date.now(),
      "keep-header",
    );
    expect(created.localId).toBe("keep-header");
    enqueueInvoiceUpdate(
      UID,
      "keep-header",
      { ...newInvoice(), id: "keep-header", party_name: "اسم جديد", subtotal: 2865, total: 2865, paid_amount: 0 } as never,
      [{ id: "k1", product_id: "p1", product_name: "بند", unit: "قطعة", qty: 1, price: 865, total: 865 }] as never,
    );
    const row = readQueue(UID).find((q) => q.localId === "keep-header" || q.invoiceId === "keep-header");
    expect(row).toBeTruthy();
    expect(Number(row!.invoice.total)).toBe(2865);
    expect(Number(row!.invoice.subtotal)).toBe(2865);
    expect(String(row!.invoice.party_name)).toBe("اسم جديد");
  }, 60_000);
});
