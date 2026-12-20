import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { readOfflineEntry, resetOfflineCacheForTests, writeOfflineEntry } from "./offline-cache";
import { rememberLocalPayment } from "./local-payments";
import type { Invoice, Payment } from "./types";

/**
 * **حفظ سند القبض في أقل من ثانية** (٢٠ ديسمبر ٢٠٢٦، مينا: «على حفظ تجمد وخلاص»، والزرار واقف
 * على «...»).
 *
 * السند بقى بيتحفظ على الجهاز الأول (التحول للمحلي)، و`rememberLocalPayment` بتقرا نسخة الجهاز
 * كلها (`readOfflineEntry` → `read`) عشان تضيف صف. على بيانات مينا (١٠٧٣٢ فاتورة + ٣٣٠٠ سند)
 * النسخة دي ~١١ ميجا، وقرايتها + تحويلها بتقف على الـUI thread قبل ما النافذة تقفل.
 *
 * الحارس بيقيس الحفظ نفسه على الأحجام الحقيقية: لو عدّى الثانية، الاختبار بيفشل.
 */
const UID = "u-speed";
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
    invoice_items: [
      { id: `l-${i}`, invoice_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, product_id: `p${i % 3000}`, qty: 2, price: 600, total: 1200 },
    ],
  }) as unknown as Invoice;

const payment = (i: number): Payment =>
  ({
    id: `pay-${String(i).padStart(6, "0")}`,
    party_id: `c${i % 400}`,
    party_type: "customer",
    direction: "in",
    amount: 500,
    method: "نقدي",
    paid_at: new Date(Date.UTC(2025, 5, 1) + i * 60_000).toISOString(),
  }) as unknown as Payment;

const newPayment = (id: string): Payment =>
  ({ id, party_id: "c1", party_type: "customer", direction: "in", amount: 500, method: "نقدي", paid_at: new Date().toISOString() }) as unknown as Payment;

describe("سرعة حفظ سند القبض على أحجام مينا", () => {
  beforeEach(async () => {
    resetOfflineCacheForTests();
    await writeOfflineEntry(UID, "invoices", {
      data: Array.from({ length: N_INV }, (_, i) => invoice(i)),
      savedAt: Date.now(),
      queryKey: ["invoices"],
    } as never);
    await writeOfflineEntry(UID, "payments", {
      data: Array.from({ length: N_PAY }, (_, i) => payment(i)),
      savedAt: Date.now(),
      queryKey: ["payments"],
    } as never);
    // نسخة الطرف اللي النافذة بتحفظ فيها كمان.
    await writeOfflineEntry(UID, "party_payments:c1", { data: [], savedAt: Date.now(), queryKey: ["party_payments", "c1"] } as never);
  });

  it(`الحفظ بيخلص في أقل من ${BUDGET_MS} مللي`, async () => {
    const started = performance.now();
    await rememberLocalPayment(UID, newPayment("pay-new-1"));
    const took = performance.now() - started;
    console.log(`[قياس] حفظ سند قبض: ${took.toFixed(1)} مللي`);
    expect(took).toBeLessThan(BUDGET_MS);
  });

  it(`بعد فتح البرنامج (النسخة مش في الذاكرة): الحفظ بيخلص في أقل من ${BUDGET_MS} مللي`, async () => {
    // النسخة اللي في الذاكرة بتتمسح، واللي في التخزين بيفضل: ده حال أول سند بعد فتح البرنامج.
    resetOfflineCacheForTests();
    const started = performance.now();
    await rememberLocalPayment(UID, newPayment("pay-cold-1"));
    const took = performance.now() - started;
    console.log(`[قياس] حفظ سند قبض بعد فتح البرنامج: ${took.toFixed(1)} مللي`);
    expect(took).toBeLessThan(BUDGET_MS);
  });

  it("والسند نفسه وصل للنسخة (الحفظ مش سريع على حساب الضياع)", async () => {
    await rememberLocalPayment(UID, newPayment("pay-new-2"));
    const saved = await readOfflineEntry<Payment[]>("payments", UID);
    expect(Array.isArray(saved)).toBe(true);
    expect((saved as Payment[]).some((p) => p.id === "pay-new-2")).toBe(true);
  });
});
