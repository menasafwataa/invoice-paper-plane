import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * شاشة الفاتورة لازم ترسم التعديل المعلّق، مش نسخة السيرفر القديمة.
 *
 * الجهاز مش دايماً حامل نسخة محفوظة للفاتورة (الويندو اللي بيحفظ البنود محدود)، وساعتها الشاشة كانت
 * بترسم اللي جاي من السيرفر من غير أي تطبيق للتعديل — وفوقه بانر «نسخة محلية — التعديل لسه ما اتبعتش».
 * يعني نفس الشاشة بتقول إن فيه تعديل وبتوري الأرقام القديمة (مينا، ١٦ ديسمبر ٢٠٢٦).
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("شاشة الفاتورة والتعديل المعلّق", () => {
  it("بتطبّق التعديل المعلّق فوق نسخة السيرفر", () => {
    const src = read("src/routes/_authenticated/invoice.$id.tsx");
    expect(src).toMatch(/asEditedInvoice\(invoiceRead\.data, queuedEdit\)/);
  });
});
