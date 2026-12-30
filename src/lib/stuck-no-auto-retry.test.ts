import { beforeEach, describe, expect, it, vi } from "vitest";
import { enqueueInvoice, flushQueue, MAX_SEND_FAILURES, readQueue, RETRY_MAX_MS, retryQueued } from "./offline-queue";
import type { NewInvoice } from "./data";

/**
 * المستند اللي السيرفر رفضه مايتحاولش تلقائيًا تاني.
 *
 * كل محاولة بتحرّك `oqueue-change`، وكل شاشة بتقرا الطابور وبتعيد حساب الأرصدة من كل المستندات.
 * إعادة محاولة مستند مرفوض كل عشر دقايق = شغل ثقيل في أي شاشة، حتى الإعدادات، وبلا فايدة:
 * السيرفر رافضه مش هيقبله لوحده.
 */
/**
 * **سطر واحد على الأقل** (٣٠ ديسمبر ٢٠٢٦): `enqueueInvoice` بترفض الفاتورة اللي إجماليها > ٠ وبلا
 * بنود (`assertInvoiceHasItems`) قبل ما تدخل الطابور — والحارس هنا عن الرفض وإعادة المحاولة، مش عن
 * البنود. الفواتير بقت ببند واحد عشان الاختبار يقيس اللي هو مكتوب له.
 */
const lineFor = (total: number) => [{ product_id: "p1", qty: 1, price: total, total } as never];
const inv = (total: number): NewInvoice => ({ invoice_type: "cash_sale", party_id: null, party_name: "x", subtotal: total, discount: 0, total, paid_amount: 0, notes: null });

describe("مستند مرفوض مايتحاولش تلقائيًا", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("scope-v1:u1", JSON.stringify({ company_id: "c-test", branch_id: null }));
    localStorage.setItem("ocache-v2:epoch:u1", "e-test");
  });

  it("بعد خمس رفوض مايتحاولش حتى بعد ما يعدّي وقت التأخير الأطول", async () => {
    enqueueInvoice("u1", inv(1971), lineFor(1971), 1000);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T18:00:00Z"));
    try {
      const calls = { n: 0 };
      const refuse = async () => {
        calls.n++;
        throw new Error('new row violates row-level security policy for table "invoices"');
      };
      for (let i = 0; i < MAX_SEND_FAILURES; i++) {
        await flushQueue("u1", refuse, () => true);
        vi.advanceTimersByTime(RETRY_MAX_MS);
      }
      const entry = readQueue("u1")[0]!;
      expect(entry.stuck).toBe(true);
      expect(calls.n).toBe(MAX_SEND_FAILURES);

      // عشر دورات كاملة من غير أي لمسة منه: صفر محاولات، والمستند وسببه مكانهم.
      for (let i = 0; i < 10; i++) {
        vi.advanceTimersByTime(RETRY_MAX_MS);
        const r = await flushQueue("u1", refuse, () => true);
        expect(r.failed).toBe(0);
        expect(r.remaining).toBe(1);
      }
      expect(calls.n).toBe(MAX_SEND_FAILURES);
      expect(readQueue("u1")[0]!.lastErrorRaw).toContain("row-level security");
    } finally {
      vi.useRealTimers();
    }
  });

  it("«جرّب تاني» بيرجّعه للطابور فورًا من غير ما يستنى التأخير", async () => {
    enqueueInvoice("u1", inv(500), lineFor(500), 1000);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T18:00:00Z"));
    try {
      const refuse = async () => {
        throw new Error("refused");
      };
      for (let i = 0; i < MAX_SEND_FAILURES; i++) {
        await flushQueue("u1", refuse, () => true);
        vi.advanceTimersByTime(RETRY_MAX_MS);
      }
      expect(readQueue("u1")[0]!.stuck).toBe(true);
      expect(retryQueued("u1", readQueue("u1")[0]!.localId)).toBe(true);
      expect(readQueue("u1")[0]!.stuck).toBeUndefined();
      let sent = 0;
      const ok = async () => {
        sent++;
      };
      await flushQueue("u1", ok, () => true);
      expect(sent).toBe(1);
      expect(readQueue("u1")).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("الرفض اللي كلامه فيه «refused» بيتعدّ رفض ويتقفل، مش انقطاع", async () => {
    // الكلمة دي كانت في كلمات الشبكة، فالرفض كان بيتقري انقطاع: `failed` صفر، `failures` ما بتزيدش،
    // والمستند يفضل بيتعاد كل دورة للأبد من غير ما يقف ولا يقول سببه.
    enqueueInvoice("u1", inv(700), lineFor(700), 1000);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T18:00:00Z"));
    try {
      const calls = { n: 0 };
      const refuse = async () => {
        calls.n++;
        throw new Error("insert refused by policy");
      };
      for (let i = 0; i < MAX_SEND_FAILURES; i++) {
        const r = await flushQueue("u1", refuse, () => true);
        expect(r.failed).toBe(1);
        vi.advanceTimersByTime(RETRY_MAX_MS);
      }
      const entry = readQueue("u1")[0]!;
      expect(entry.failures).toBe(MAX_SEND_FAILURES);
      expect(entry.stuck).toBe(true);
      vi.advanceTimersByTime(RETRY_MAX_MS);
      const after = await flushQueue("u1", refuse, () => true);
      expect(after.failed).toBe(0);
      expect(after.waiting).toBe(1);
      expect(calls.n).toBe(MAX_SEND_FAILURES);
    } finally {
      vi.useRealTimers();
    }
  });
});
