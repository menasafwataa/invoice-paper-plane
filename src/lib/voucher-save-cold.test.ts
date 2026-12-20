import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { resetOfflineCacheForTests, writeOfflineEntry } from "./offline-cache";
import { rememberLocalPayment } from "./local-payments";
import type { Invoice, Payment } from "./types";

/**
 * **حفظ سند القبض بعد فتح البرنامج على جهاز مينا** (٢٠ ديسمبر ٢٠٢٦: «على حفظ تجمد وخلاص»).
 *
 * نسخة الجهاز مش قايمة واحدة: فيها صف لكل فاتورة (`invoice:<id>`) وصف للطرف. والحفظ المحلي
 * للسند كان بيكتب صفه بـ`writeOfflineEntry`، وهي بتقرا **النسخة كلها** الأول (`read` →
 * `loadSnapshot` = كل الصفوف من التخزين) عشان تضيف صف واحد. على جهازه ده آلاف الصفوف، فالحفظ
 * بيقف ثواني والنافذة مفتوحة على «...».
 *
 * الحارس بيقيس الحفظ على نفس شكل جهازه: صف لكل فاتورة + السندات، والنسخة مش في الذاكرة.
 */
const UID = "u-cold";
const N_INV = 10_732;
const N_PAY = 3_300;
const BUDGET_MS = 1_000;

const invoice = (i: number): Invoice =>
  ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    number: String(1000 + i),
    invoice_type: "credit_sale",
    party_id: `c${i % 400}`,
    party_name: `عميل ${i % 400}`,
    subtotal: 1200,
    discount: 0,
    total: 1200,
    paid_amount: 0,
    created_at: new Date(Date.UTC(2025, 0, 1) + i * 3_600_000).toISOString(),
    invoice_items: [{ id: `l-${i}`, invoice_id: `inv-${i}`, product_id: `p${i % 3000}`, qty: 2, price: 600, total: 1200 }],
  }) as unknown as Invoice;

const payment = (i: number): Payment =>
  ({ id: `pay-${String(i).padStart(6, "0")}`, party_id: `c${i % 400}`, party_type: "customer", direction: "in", amount: 500, method: "نقدي", paid_at: new Date(Date.UTC(2025, 5, 1) + i * 60_000).toISOString() }) as unknown as Payment;

const fresh = (id: string): Payment =>
  ({ id, party_id: "c1", party_type: "customer", direction: "in", amount: 500, method: "نقدي", paid_at: new Date().toISOString() }) as unknown as Payment;

describe("حفظ السند على شكل نسخة جهاز مينا", () => {
  beforeEach(async () => {
    resetOfflineCacheForTests();
    await writeOfflineEntry(UID, "invoices", { data: Array.from({ length: N_INV }, (_, i) => invoice(i)), savedAt: Date.now(), queryKey: ["invoices"] } as never);
    await writeOfflineEntry(UID, "payments", { data: Array.from({ length: N_PAY }, (_, i) => payment(i)), savedAt: Date.now(), queryKey: ["payments"] } as never);
    await writeOfflineEntry(UID, "party_payments:c1", { data: [], savedAt: Date.now(), queryKey: ["party_payments", "c1"] } as never);
    // صف لكل فاتورة، زي ما شاشة الفاتورة بتحفظ نسختها.
    for (let i = 0; i < N_INV; i += 1) {
      await writeOfflineEntry(UID, `invoice:${invoice(i).id}`, { data: invoice(i), savedAt: Date.now() } as never);
    }
    resetOfflineCacheForTests();
  }, 240_000);

  it(`الحفظ بيخلص في أقل من ${BUDGET_MS} مللي`, async () => {
    const started = performance.now();
    await rememberLocalPayment(UID, fresh("pay-cold-1"));
    const took = performance.now() - started;
    console.log(`[قياس] حفظ سند على ${N_INV} صف: ${took.toFixed(1)} مللي`);
    expect(took).toBeLessThan(BUDGET_MS);
  });
});
