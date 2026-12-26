import { beforeEach, describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";

import { hydrateOfflineCache, offlineStorageKey, readOfflineEntry, resetOfflineCacheForTests, serializeSnapshot } from "./offline-cache";

/**
 * **البداية ما تقراش البنود** (٢٦ ديسمبر ٢٠٢٦، قياس vc396: الفتح ١٣ ثانية).
 *
 * مدخل `invoice_items` هو أكبر حاجة في التخزين (١٢.٨ ميجا على بيانات مينا). الرئيسية مش محتاجاه،
 * وقراءته في البداية بتتحسب على مسار الرسم. القاعدة: البداية تقرا اللي الشاشة الأولى محتاجاه بس،
 * والبنود تتقرا **لما حد يطلبها** — والطلب ده لازم يفضل شغال.
 */

const USER = "u-lazy";
const INV = 600;
const ITEMS = 2000;

const invoices = Array.from({ length: INV }, (_, i) => ({ id: `inv-${i}`, number: String(i), total: 100, created_at: "2026-12-16T10:00:00.000Z" }));
const items = Array.from({ length: ITEMS }, (_, i) => ({ id: `line-${i}`, invoice_id: `inv-${i % INV}`, qty: 1, price: 10 }));

const seed = () =>
  localStorage.setItem(
    offlineStorageKey(USER),
    serializeSnapshot({
      invoices: { data: invoices, savedAt: Date.now(), queryKey: ["invoices"] },
      invoice_items: { data: items, savedAt: Date.now(), queryKey: ["invoice_items"] },
      products: { data: [{ id: "p1" }], savedAt: Date.now() },
    } as never),
  );

beforeEach(() => {
  localStorage.clear();
  resetOfflineCacheForTests();
});

describe("أول رسم ما بيفكّش البنود", () => {
  it("البنود مش في الكاش بعد التحميل، والفواتير موجودة", async () => {
    seed();
    const qc = new QueryClient();
    await hydrateOfflineCache(qc, USER);

    expect(qc.getQueryData(["invoice_items"])).toBeUndefined();
    expect(Array.isArray(qc.getQueryData(["invoices"]))).toBe(true);
    // والسقف لسه شغال: ٦٠٠ فاتورة بيدخل منهم ٥٠٠ في أول رسم.
    expect((qc.getQueryData(["invoices"]) as unknown[]).length).toBe(500);
  });

  it("و«الباقي بعد أول رسم» ما بيجيبهمش كمان", async () => {
    seed();
    const qc = new QueryClient();
    await hydrateOfflineCache(qc, USER);
    await new Promise((r) => setTimeout(r, 120));
    expect(qc.getQueryData(["invoice_items"])).toBeUndefined();
    // الفواتير بس هي اللي بتكمّل.
    expect((qc.getQueryData(["invoices"]) as unknown[]).length).toBe(INV);
  });

  it("واللي بيطلب البنود بيلاقيها — القراءة عند الطلب شغالة", async () => {
    seed();
    const qc = new QueryClient();
    await hydrateOfflineCache(qc, USER);
    const rows = await readOfflineEntry<unknown[]>("invoice_items", USER);
    expect(Array.isArray(rows)).toBe(true);
    expect(rows?.length).toBe(ITEMS);
  });
});
