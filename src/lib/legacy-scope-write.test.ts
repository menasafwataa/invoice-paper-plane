import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { markLegacyScope, type QueuedWrite } from "./write-queue";

/**
 * **حركة قديمة من غير شركة مسجّلة** (١٩ ديسمبر ٢٠٢٦).
 *
 * الحركات اللي اتكتبت قبل ما `companyId` يتسجل مالهاش شركة، فبتتبعت على **الشركة النشطة وقت
 * الإرسال** — شغل شركة «أ» ممكن يتكتب على «ب». ما ينفعش نوقفها (شغل الناس هيتعلّق)، وما ينفعش
 * نسكت (رقم بيتغيّر من غير ما حد يعرف) ⇒ بتتعلّم وتظهر بسطر قبل الإرسال.
 */
const w = (over: Partial<QueuedWrite>) => ({ qid: "q", clientId: "c", createdAt: 1, attempts: 0, op: "expense", args: {} as never, ...over }) as QueuedWrite;

describe("تعليم الحركات القديمة", () => {
  it("اللي مالهاش companyId بتتعلّم", () => {
    const out = markLegacyScope([w({})]);
    expect(out[0]!.legacyScope).toBe(true);
  });

  it("اللي ليها companyId ما بتتعلّمش", () => {
    const out = markLegacyScope([w({ companyId: "A" })]);
    expect(out[0]!.legacyScope).toBeUndefined();
  });

  it("الدالة نقية: ما بتغيّرش الأصل", () => {
    const original = w({});
    markLegacyScope([original]);
    expect(original.legacyScope).toBeUndefined();
  });

  it("الشاشة بتعرض السطر قبل الإرسال", () => {
    const src = readFileSync(resolve(process.cwd(), "src/components/app/PendingWritesDialog.tsx"), "utf8");
    expect(src).toContain("w.legacyScope &&");
    expect(src).toContain("حركة قديمة من غير شركة مسجّلة");
    // وبيتعلّم عند القراءة، مش عند الإرسال
    expect(src).toContain("markLegacyScope(readWrites(userId))");
  });
});
