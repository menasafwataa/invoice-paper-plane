import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * ضغطة رجوع واحدة ترجّع من الفاتورة للقايمة.
 *
 * مينا (16 ديسمبر 2026): «لما اكون فاتح فاتوره واجي ارجع لورا مش بترجع بسهوله لازم ندوس كذا مره».
 *
 * السبب في الكود: زرار الرجوع في `PageHeader` بينادي `router.history.back()` — خطوة واحدة في سجل
 * التنقل. والسجل بيزيد خطوات من غير ما مينا يقصد:
 *  - الفاتورة اللي بتتفتح من توست «فتح الفاتورة» بعد الحفظ (src/routes/_authenticated/route.tsx:487)
 *    بتضيف خطوة فوق شاشة الفاتورة الجديدة، والرجوع بيرجّعه لنموذج فيه تعديلات → الـblocker بيسأل
 *    «تسيب التعديلات؟» فيبان كأن الرجوع ما اشتغلش.
 *  - اختيار صنف في شاشة حركة الصنف (product-movement.tsx:249) بيدفع خطوة لكل صنف.
 *
 * التصليح: الشاشة اللي بتعرف وجهتها بتقولها (`backTo`)، وضغطة واحدة تروح لها. والتنقلات اللي
 * مش تنقّل حقيقي (فتح من توست، اختيار صنف) بقت replace مش push.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("الرجوع ضغطة واحدة", () => {
  it("زرار الرجوع بياخد وجهة صريحة", () => {
    const src = read("src/components/app/PageHeader.tsx");
    expect(src).toMatch(/backTo\?: string/);
    expect(src).toMatch(/if \(backTo\)/);
  });

  it("شاشة الفاتورة بترجّع لقايمة الفواتير على طول", () => {
    const src = read("src/routes/_authenticated/invoice.$id.tsx");
    const headers = src.match(/<PageHeader back[^>]*>/g) ?? [];
    expect(headers.length).toBeGreaterThanOrEqual(3);
    for (const h of headers) expect(h).toContain('backTo="/invoices"');
  });

  it("فتح الفاتورة من التوست ما بيضيفش خطوة في السجل", () => {
    const src = read("src/routes/_authenticated/route.tsx");
    expect(src).toMatch(/to: "\/invoice\/\$id", params: \{ id: savedId \}, replace: true/);
  });

  it("اختيار صنف في حركة الصنف ما بيضيفش خطوة", () => {
    const src = read("src/routes/_authenticated/product-movement.tsx");
    expect(src).toMatch(/navigate\(\{ search: \{ id: p\.id \}, replace: true \}\)/);
  });
});
