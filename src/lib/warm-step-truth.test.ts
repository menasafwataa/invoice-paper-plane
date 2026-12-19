import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * سجل خطوات التنزيل كان بيكدب (١٩ ديسمبر ٢٠٢٦): خطوة بصفر طلبات كانت بتتسجل `ok: true`
 * (`products: ms=1, requests=0, ok=true`)، وده اللي خلّى عيب التنزيل مستخبي أسبوع — كل الخطوات
 * «ناجحة» والشاشات فاضية.
 *
 * الحارس ده بيمسك القاعدة نفسها في الكود: صفر طلبات ⇒ مش نجاح + سبب، وأي خطأ بيتسجل بنصه.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/lib/warmup.ts"), "utf8");
const STATS = readFileSync(resolve(process.cwd(), "src/lib/download-stats.ts"), "utf8");

describe("سجل خطوات التنزيل", () => {
  it("صفر طلبات = مش نجاح، ومعاه سبب مقروء", () => {
    expect(SRC).toContain("const stepRequests = downloadRequestCount() - requestsBefore;");
    // الشرط المقصود: صفر طلبات ⇒ مش نجاح. (بيتبعه شرط تاني: خطوة اتلغت مش نجاح كمان.)
    expect(SRC).toContain("ok: !stepFailed && stepRequests > 0");
    expect(SRC).toContain('note: "مفيش طلب اتبعت في الخطوة دي"');
  });

  it("الخطأ بيتسجل بنصه في نفس السجل", () => {
    expect(SRC).toContain("...(lastError ? { error: lastError } : {})");
    expect(STATS).toContain("note?: string;");
    expect(STATS).toContain("error?: string;");
  });
});
