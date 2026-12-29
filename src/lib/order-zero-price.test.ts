import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **صفر مش سعر صالح في الطلبية** (٢٩ ديسمبر ٢٠٢٦، مراجعة الفلوس).
 *
 * طلبية ٥ عند مينا (اسلام سوبر ماركت الاسراء، ٧ ديسمبر، طلعت منها CR-10625): ١١ سطر كلهم
 * `price = 0`، والطلبية قرت ٠٫٠٠ — والطلب الحقيقي بسعر الكارت ٥٬٢٢٨٫٥٠. السبب `priceFor` بترجّع
 * صفر لصنف مش في اللستة، والحارس كان بيرفض السالب بس.
 */
const SRC = stripComments(readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-order.tsx"), "utf8"));

describe("الطلبية: مفيش سطر بسعر صفر", () => {
  it("السطر الكلامي بصنف مش موجود أو سعره صفر ما بيتضافش", () => {
    expect(SRC).toContain("if (!p || !(price > 0)) {");
    expect(SRC).toContain("skipped.push(line.name);");
    expect(SRC).toContain("continue;");
  });

  it("والاسم بيتقال مع «مش لاقي» بدل السكوت", () => {
    expect(SRC).toContain("const missing = [...order.unmatched, ...skipped];");
    expect(SRC).toContain('toast.message(t("مش لاقي: {v0}"');
  });

  it("الإضافة اليدوية بسعر صفر بتترفض برسالة", () => {
    expect(SRC).toContain('toast.error(t("سعر «{name}» صفر — اكتب السعر الأول"');
  });

  it("والحفظ بيتوقف على أي بند سعره صفر", () => {
    expect(SRC).toContain("const zeroPriced = items.find((it) => !(Number(it.price) > 0));");
    expect(SRC).toContain('toast.error(t("سعر «{name}» صفر — اكتب سعره قبل الحفظ"');
  });
});
