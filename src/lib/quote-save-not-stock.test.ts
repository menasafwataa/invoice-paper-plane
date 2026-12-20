import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **عرض السعر ما بيقفش على حوار مخزون** (١٩ ديسمبر ٢٠٢٦).
 *
 * `isSale` بتشمل `isQuote` (عشان التسعير)، ففحص المخزون في `save` كان بيشتغل على عروض الأسعار كمان.
 * عرض ٢٠ كرتونة والمخزون ٥ ⇒ حوار «الكمية أكبر من المتوفر — تكمل؟»؛ ولو الحوار اتقفل، `save` بترجع
 * من غير أي رسالة: الصفحة تفضل، مفيش توست، ومفيش عرض سعر لا على السيرفر ولا على الجهاز.
 *
 * عرض السعر وعد بسعر، مش صرف من الرف.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

describe("حفظ عرض السعر", () => {
  it("فحص المخزون مش بيشتغل على عرض السعر", () => {
    expect(SRC).toContain('if ((isSale && !isQuote) || type === "purchase_return") {');
    expect(stripComments(SRC)).not.toContain('if (isSale || type === "purchase_return") {');
  });

  it("مسار الحفظ بيسجّل العرض في الطابور وبينتقل للقايمة", () => {
    expect(SRC).toContain('op: "quotation"');
    expect(SRC).toContain('navigate({ to: "/quotations" })');
  });
});
