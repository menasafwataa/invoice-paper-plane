import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";

/**
 * سرعة التنقل على بيانات مينا الكبيرة — قياس مش تقدير (٢٠ ديسمبر ٢٠٢٦).
 *
 * مينا قال: التنقل بين الشاشات أقل من ثانية. الميرور (بنود الفواتير اللي الشاشات بتقرا منه
 * أوفلاين) عنده **٣٨ ألف فاتورة**، وده بيقرب ٤٠ ميجا نص. البنش بيقيس الدوال الحقيقية
 * (`writeLinesMirror`/`readLinesMirror`) على نفس الحجم، وبيقيس تكلفة المسارات اللي كل شاشة
 * بتعملها على الجهاز.
 */
vi.mock("./scope", () => ({ cacheScope: () => "company-1" }));

const UID = "u1";
const VERSION = "ocache-v2";

const invoice = (i: number) => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  number: String(1000 + i),
  invoice_type: i % 2 ? "credit_sale" : "cash_sale",
  party_id: `11111111-0000-4000-8000-${String(i % 900).padStart(12, "0")}`,
  party_name: `عميل رقم ${i % 900}`,
  subtotal: 1200,
  discount: 0,
  total: 1200,
  paid_amount: i % 3 === 0 ? 1200 : 0,
  notes: null,
  created_at: new Date(Date.UTC(2025, 0, 1) + i * 3_600_000).toISOString(),
  invoice_items: [0, 1, 2].map((k) => ({
    id: `22222222-0000-4000-8000-${String(i * 3 + k).padStart(12, "0")}`,
    invoice_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    product_id: `33333333-0000-4000-8000-${String((i + k) % 500).padStart(12, "0")}`,
    product_name: `صنف رقم ${(i + k) % 500} — اسم طويل شوية زي أسماء الأصناف الحقيقية`,
    qty: 1 + (k % 3),
    unit_factor: 1,
    price: 400,
    discount: 0,
    total: 400 * (1 + (k % 3)),
  })),
});

const mem = new Map<string, string>();
const memStorage = {
  get length() {
    return mem.size;
  },
  clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null,
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => void mem.delete(k),
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
} as Storage;
Object.defineProperty(globalThis, "localStorage", { value: memStorage, configurable: true, writable: true });

const ROWS = 38_000;

describe("سرعة الميرور على ٣٨ ألف فاتورة", () => {
  it("قياس الحفظ والقراءة الباردة والساخنة", async () => {
    localStorage.setItem(`${VERSION}:epoch:${UID}`, "epoch-1");
    localStorage.setItem(`${VERSION}:lines-nonce:${UID}`, "nonce-1");
    vi.resetModules();
    const m = (await import("./offline-cache")) as typeof import("./offline-cache");

    // الجلسة: `readOfflineEntry` بيقرا باسم المستخدم المسجّل على الجهاز.
    localStorage.setItem(
      "sb-ocache-auth-token",
      JSON.stringify({ user: { id: UID }, access_token: "t", refresh_token: "r", expires_at: 9e9 }),
    );
    const rows = Array.from({ length: ROWS }, (_, i) => invoice(i));
    const t0 = performance.now();
    await m.writeLinesMirror(UID, rows as never, null);
    const writeMs = performance.now() - t0;
    const stored = Array.from(mem.values()).reduce((a, s) => a + s.length, 0);

    // قراءة باردة: أول مرة بعد إعادة التحميل — بتقرا النص وتفكّه.
    vi.resetModules();
    const cold = (await import("./offline-cache")) as typeof import("./offline-cache");
    const t1 = performance.now();
    const first = await cold.readLinesMirror(UID);
    const coldMs = performance.now() - t1;

    // قراءة ساخنة: كل تنقل بيعيد النداء والـparse متخزّن — اللي فاضل هو قراءة النص كله + regex.
    const fullReadsBefore = cold.linesFullReadsForTests();
    const warm: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      const again = await cold.readLinesMirror(UID);
      warm.push(performance.now() - t);
      expect(again).toBe(first);
    }

    // قايمة الفواتير على الجهاز: الهيدرز بس (اللي شاشة الفواتير بتقراه).
    const headers = rows.map(({ invoice_items: _drop, ...rest }) => rest);
    const t3 = performance.now();
    await m.writeOfflineEntry(UID, "invoices", { data: headers, savedAt: Date.now() });
    const listWriteMs = performance.now() - t3;
    vi.resetModules();
    const fresh2 = (await import("./offline-cache")) as typeof import("./offline-cache");
    const t4 = performance.now();
    const listCold = await fresh2.readOfflineEntry<unknown[]>("invoices", UID);
    const listColdMs = performance.now() - t4;
    const listWarm: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      await fresh2.readOfflineEntry("invoices", UID);
      listWarm.push(performance.now() - t);
    }

    // مسار شاشة حركة الصنف: فلترة كل الصفوف على الصنف ده.
    const t2 = performance.now();
    const productId = rows[10]!.invoice_items![0]!.product_id;
    const moves = first!.rows
      .filter((r) => (r.invoice_items ?? []).some((it) => it.product_id === productId))
      .map((r) => ({ ...r, invoice_items: (r.invoice_items ?? []).filter((it) => it.product_id === productId) }));
    const movesMs = performance.now() - t2;

    console.log(
      JSON.stringify(
        {
          صفوف: ROWS,
          حجم: (stored / 1_048_576).toFixed(2) + "MB",
          "حفظ كامل": Math.round(writeMs) + "ms",
          "قراءة باردة (أول فتح)": Math.round(coldMs) + "ms",
          "قراءات النص الكامل في ٥ نداءات ساخنة": cold.linesFullReadsForTests() - fullReadsBefore,
          "قراءة ساخنة (كل تنقل)": Math.round(warm.reduce((a, b) => a + b, 0) / warm.length) + "ms",
          "قايمة الفواتير: حفظ": Math.round(listWriteMs) + "ms",
          "قايمة الفواتير: قراءة أولى": Math.round(listColdMs) + "ms",
          "قايمة الفواتير: قراءة كل تنقل": Math.round(listWarm.reduce((a, b) => a + b, 0) / listWarm.length) + "ms",
          "صفوف القايمة": (listCold as unknown[] | undefined)?.length ?? 0,
          "حركة صنف (فلتر كل الصفوف)": Math.round(movesMs) + "ms",
          "حركات الصنف": moves.length,
        },
        null,
        2,
      ),
    );
    expect(first!.rows.length).toBe(ROWS);
  }, 300_000);
});
