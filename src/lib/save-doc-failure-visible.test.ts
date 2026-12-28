import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * **حفظ بيفشل في السكات** (٢٨ ديسمبر ٢٠٢٦، الوالد بعد قراءة نسخة مينا: ١٠ فواتير آخر اليوم بصفر بنود).
 *
 * `applyQueuedLocally` بترجّع `false` لما كتابة المستند تفشل (مثلًا الصف ييجي بلا بنود)، والشاشة كانت
 * بتكمّل وتقول «اتحفظت». النتيجة: الفاتورة في الطابور، القايمة بتعرضها، ومفيش مستند على الجهاز.
 * القاعدة: الفشل يتسجّل ويتعلّم على الفاتورة، وما يتسابش في السكات.
 */
const ROUTE = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");
const COMPACT = readFileSync(resolve(process.cwd(), "src/lib/local-queue-compact.ts"), "utf8");

describe("فشل كتابة المستند بيبان", () => {
  it("الدالة بتسجّل السبب في سجل الأخطاء قبل ما ترجّع false", () => {
    expect(COMPACT).toContain("logBoundaryError(e, `apply-queued:${localId}`)");
  });

  it("نداء الحفظ المحلي بيعلّم الفاتورة لو الكتابة فشلت", () => {
    expect(ROUTE).toContain("!(await applyQueuedLocally(uid, parked.localId))");
    expect(ROUTE).toContain("noteMissingDeviceCopy(uid, inv.id)");
  });

  it("ونفس الحاجة في مسار الطابور التاني", () => {
    expect(ROUTE).toContain("!(await applyQueuedLocally(queuedUid, parked.localId))");
    expect(ROUTE).toContain("noteMissingDeviceCopy(queuedUid, inv.id)");
  });

  it("مفيش نداء بلا فحص للنتيجة", () => {
    const bare = ROUTE.match(/await applyQueuedLocally\([^)]*\);/g) ?? [];
    expect(bare).toHaveLength(0);
  });
});
