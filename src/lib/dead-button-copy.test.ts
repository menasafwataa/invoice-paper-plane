import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * **أزرار كانت بتقف ساكت** (٢٧ ديسمبر ٢٠٢٦، مراجعة «زرار بيقول حاجة ويعمل حاجة تانية»).
 *
 * التست ده بيثبّت الإصلاحات الصغيرة اللي مالهاش منطق: كل واحدة مجرد رسالة بتقول للمستخدم إيه اللي
 * حصل، أو إن الزرار مش هيعمل حاجة دلوقتي. مفيش رقم ولا حساب اتغيّر.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("أزرار ما تقفش ساكت", () => {
  it("«عن البرنامج»: رابط ما اتفتحش ⇒ رسالة فيها الرابط ونسخه", () => {
    const src = read("src/routes/_authenticated/about.tsx");
    expect(src).toContain("openLinkSafely(");
    expect(src).toContain("المتصفح منع فتح الرابط");
    expect(src).toContain('from "@/lib/clipboard"');
    expect(src).not.toContain('from "@/lib/share"');
  });

  it("«الأصناف»: حفظ اسم قسم فاضي بيقول اكتب الاسم", () => {
    const src = read("src/routes/_authenticated/products.tsx");
    expect(src).toContain('t("اكتب اسم القسم الأول")');
  });

  it("«الفريق»: حفظ هدف من غير أي تعديل بيقول عدّل الأول", () => {
    const src = read("src/components/app/TeamSection.tsx");
    expect(src).toContain("عدّل الهدف أو العمولة أو المرتب الأول");
  });
});
