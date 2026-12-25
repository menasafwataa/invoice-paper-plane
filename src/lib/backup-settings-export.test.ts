import { beforeEach, describe, expect, it } from "vitest";
import { buildDeviceBackup } from "./backup";
import { resetOfflineCacheForTests, writeOfflineEntry } from "./offline-cache";

/**
 * **الإعدادات في الملف** (٢٥ ديسمبر ٢٥٢٦، قياس vc319: ملف ٢٨٣ سجل بلا `app_settings`، والتذييل
 * واسم الشركة مش في الملف، و`_meta.missing = ["app_settings"]`).
 *
 * السبب: النسخة اللي على الجهاز بتقرا الإعدادات بمعرّف «آخر مستخدم»، واللي حفظها ممكن يكون معرّف
 * تاني. الاختبار بيحفظ الإعدادات تحت مستخدم، و«آخر مستخدم» على الجهاز مستخدم تاني.
 */
const USER = "u-settings-export";

beforeEach(() => {
  localStorage.clear();
  resetOfflineCacheForTests();
});

describe("تصدير الإعدادات", () => {
  it("بتدخل الملف وبتتقال في `_meta.missing`", async () => {
    localStorage.setItem("ocache-v2:last", USER);
    // الجداول الأساسية لازم تكون على الجهاز، وإلا `buildDeviceBackup` بيرفض يعمل نسخة.
    const seed: Record<string, unknown[]> = {
      products: [{ id: "pr-1", name: "بطاطس", price: 10, qty: 5 }],
      customers: [{ id: "c1", name: "أحمد علي" }],
      suppliers: [{ id: "s1", name: "مورد" }],
      invoices: [{ id: "inv-1", number: "00001", total: 100, paid_amount: 100, invoice_type: "cash_sale", created_at: "2026-12-24T09:00:00.000Z" }],
      invoice_items: [{ id: "it-1", invoice_id: "inv-1", product_id: "pr-1", qty: 1, price: 100, total: 100 }],
      payments: [{ id: "p-1", amount: 100, direction: "in", method: "نقدي", created_at: "2026-12-24T09:00:00.000Z" }],
    };
    for (const [key, rows] of Object.entries(seed)) {
      await writeOfflineEntry(USER, key, { data: rows, savedAt: Date.now() });
    }
    await writeOfflineEntry(USER, "settings", {
      data: { company_name: "شركة تجربة", footer: "تذييل-ABC" },
      savedAt: Date.now(),
    });
    const file = (await buildDeviceBackup()) as Record<string, unknown>;
    const rows = file["app_settings"] as Array<Record<string, unknown>> | undefined;
    expect(Array.isArray(rows)).toBe(true);
    expect(rows?.length).toBe(1);
    expect(String(rows?.[0]?.["footer"] ?? "")).toBe("تذييل-ABC");
    const meta = file["_meta"] as { missing?: string[] } | undefined;
    expect(meta?.missing ?? []).not.toContain("app_settings");
  });
});
