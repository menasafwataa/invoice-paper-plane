import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { readOfflineEntry, releaseSnapshotCache, resetOfflineCacheForTests, snapshotCacheKeys, writeOfflineEntry } from "./offline-cache";
import { AUTO_TRIM, noteMemorySample, noteTrimmed, overMemoryLimit, peakMemoryMB, resetPeakMemoryForTests, resetTrimForTests, shouldTrim, trimHeavyMemory, TRIM_ABOVE_MB, TRIM_BACKOFF_MS } from "./memory-trim";
import type { Invoice, Payment } from "./types";

/**
 * **ذاكرة البرنامج: نسخة واحدة مش اتنين** (٢٠ ديسمبر ٢٠٢٦). نسخة الجهاز كانت بتفضل كائنات JS كاملة
 * في الذاكرة بعد التحميل، ومعاها نفس البيانات في كاش الاستعلامات — والفواتير والبنود والسندات
 * موجودين مرتين. الحارس بيقيس الفرق على أحجام مينا.
 */
const UID = "u-mem";
const N_INV = 10_732;
const N_PAY = 3_300;

const heapMB = () => Math.round((process.memoryUsage().heapUsed / 1024 / 1024) * 10) / 10;

const invoice = (i: number): Invoice =>
  ({
    id: `inv-${i}`,
    number: String(1000 + i),
    invoice_type: "credit_sale",
    party_id: `c${i % 400}`,
    party_name: `عميل ${i % 400}`,
    subtotal: 700,
    discount: 0,
    total: 700,
    paid_amount: 0,
    stock_applied: true,
    created_at: "2026-12-20T10:00:00.000Z",
    invoice_items: Array.from({ length: 6 }, (_, k) => ({ id: `l-${i}-${k}`, invoice_id: `inv-${i}`, product_id: `p${k}`, qty: 2, price: 100, total: 200 })),
  }) as unknown as Invoice;

const payment = (i: number): Payment => ({ id: `pay-${i}`, party_id: `c${i % 400}`, party_type: "customer", direction: "in", amount: 500 }) as unknown as Payment;

describe("نسخة الجهاز في الذاكرة", () => {
  it("بعد التحميل بتتشال، والقراءة بعدها بترجع من التخزين بنفس البيانات", async () => {
    resetOfflineCacheForTests();
    await writeOfflineEntry(UID, "invoices", { data: Array.from({ length: N_INV }, (_, i) => invoice(i)), savedAt: Date.now(), queryKey: ["invoices"] } as never);
    await writeOfflineEntry(UID, "payments", { data: Array.from({ length: N_PAY }, (_, i) => payment(i)), savedAt: Date.now(), queryKey: ["payments"] } as never);

    // التحميل بيقرا النسخة كلها: دي اللحظة اللي فيها نسختين.
    {
      const loaded = await readOfflineEntry<Invoice[]>("invoices", UID);
      expect(Array.isArray(loaded)).toBe(true);
    }
    const beforeKeys = snapshotCacheKeys();
    const before = heapMB();
    // الحجم اللي بيتحرر: نفس النسخة وهي نص (ده اللي بيتحوّل لكائنات JS كاملة في الذاكرة).
    const invoicesJSON = JSON.stringify(await readOfflineEntry<Invoice[]>("invoices", UID));
    const paymentsJSON = JSON.stringify(await readOfflineEntry<Payment[]>("payments", UID));

    releaseSnapshotCache();
    expect(snapshotCacheKeys()).toBe(0);
    const after = heapMB();
    const duplicateMB = Math.round(((invoicesJSON.length + paymentsJSON.length) / 1024 / 1024) * 10) / 10;
    console.log(`[قياس] نسخة الجهاز في الذاكرة: ${beforeKeys} مفتاح · ${duplicateMB} ميجا نص · heap قبل ${before} ميجا · بعد ${after} ميجا`);

    // البيانات نفسها لسه: القراءة بترجع من التخزين.
    const again = await readOfflineEntry<Invoice[]>("invoices", UID);
    expect((again as Invoice[]).length).toBe(N_INV);
  }, 240_000);
});

describe("حد الذاكرة", () => {
  it("التفضية شغالة بس فوق بصمته وبتهدّي، والسقف فوق البصمة الحقيقية", () => {
    // ٢٢ ديسمبر ٢٠٢٦: البصمة على جهازه ١٨٩٫٨ ميجا والنظام قتل العملية عند ٣٦٨. السقف ٢٤٠ بينهم،
    // والتفضية شغالة بس **بتهدّي دقيقتين** بعد كل مرة — الحلقة القديمة (تفضية على طول) هي اللي
    // كانت بتخلي البرنامج يعيد التحميل باستمرار.
    expect(AUTO_TRIM).toBe(true);
    resetTrimForTests();
    const T = 10_000_000;
    expect(shouldTrim({ usedMB: TRIM_ABOVE_MB + 1, limitMB: 1964 }, T)).toBe(true);
    // بعد التفضية: نفس الرقم مش بيفضّي تاني قبل التهدئة.
    noteTrimmed(T);
    expect(shouldTrim({ usedMB: TRIM_ABOVE_MB + 1, limitMB: 1964 }, T + TRIM_BACKOFF_MS - 1)).toBe(false);
    expect(shouldTrim({ usedMB: TRIM_ABOVE_MB + 1, limitMB: 1964 }, T + TRIM_BACKOFF_MS)).toBe(true);
    // تحت السقف: مفيش تفضية أصلًا، ولو النبضة مش عارفة الرقم مفيش تفضية.
    resetTrimForTests();
    expect(shouldTrim({ usedMB: 189.8, limitMB: 1964 }, T)).toBe(false);
    expect(shouldTrim(null, T)).toBe(false);
    expect(TRIM_ABOVE_MB).toBeGreaterThan(189.8);
    expect(overMemoryLimit({ usedMB: TRIM_ABOVE_MB + 1, limitMB: 1964 })).toBe(true);
    expect(overMemoryLimit({ usedMB: 189.8, limitMB: 1964 })).toBe(false);
    expect(overMemoryLimit(null)).toBe(false);
  });

  it("بيسجل قمة الذاكرة (الرقم اللي قبل القفلة)", () => {
    resetPeakMemoryForTests();
    noteMemorySample({ usedMB: 120, limitMB: 1964 });
    noteMemorySample({ usedMB: 189.8, limitMB: 1964 });
    noteMemorySample({ usedMB: 150, limitMB: 1964 });
    expect(peakMemoryMB()).toBe(189.8);
  });

  it("التفضية بتشيل النسخة والكاش من غير ما تمسح بيانات", () => {
    let released = 0;
    let dropped = 0;
    trimHeavyMemory({ releaseSnapshot: () => (released += 1), dropQueries: () => (dropped += 1) });
    expect(released).toBe(1);
    expect(dropped).toBe(1);
  });
});
