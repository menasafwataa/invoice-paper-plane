/**
 * **قايمة ناقصة ما تمسحش سندات** (٢٨ ديسمبر ٢٠٢٦، بوابة المراجعة: سندات مينا ٣,٩٢٣ ⇒ ٩).
 *
 * التستات دي بتقفل الأبواب التلاتة اللي اتفتحت في نفس الليلة: الحذف بالفرق في `writeOfflineEntry`،
 * و`numberExistingReceipts` بتكتب قايمة ناقصة فوق `payments`، و`complete: true` على ملف ناقص.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("مفيش حذف للسندات بسبب كتابة قايمة", () => {
  it("writeOfflineEntry مفيش فيها noteDbDelete", () => {
    const src = read("src/lib/offline-cache.ts");
    const start = src.indexOf("export async function writeOfflineEntry(");
    const end = src.indexOf("await writeOfflineEntryOnly(", start);
    expect(start).toBeGreaterThan(-1);
    // التعليق نفسه بيشرح الفرع اللي اتشال، فبنستثني سطور التعليق قبل الفحص.
    const body = src
      .slice(start, end)
      .split("\n")
      .filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l))
      .join("\n");
    expect(body).not.toContain("noteDbDelete");
    expect(body).not.toContain("payment:");
  });

  it("الحذف بالمعرّف لسه موجود في مساره (طابور الحذف)", () => {
    expect(read("src/lib/local-db-session.ts")).toContain("deleteMarkedPayments");
  });
});

describe("numberExistingReceipts ما تكتبش فوق payments بقايمة ناقصة", () => {
  const src = read("src/lib/doc-numbers.ts");

  it("بتقارن بعدد القاعدة قبل الكتابة", () => {
    expect(src).toContain("db-payments-count:v1:");
    expect(src).toContain("const listIsWhole =");
    expect(src).toContain("if (listIsWhole) {");
  });

  it("ما تقفلش العلامة لما القايمة ناقصة", () => {
    expect(src).toContain("if (!listIsWhole) {");
    const guardAt = src.indexOf("if (!listIsWhole) {");
    const doneAt = src.indexOf("DONE_KEY(user), JSON.stringify");
    expect(guardAt).toBeGreaterThan(-1);
    expect(doneAt).toBeGreaterThan(guardAt);
  });
});

describe("النسخة ما تقولش «كاملة» وهي ناقصة السندات", () => {
  const src = read("src/lib/backup.ts");

  it("complete بتحسب السندات", () => {
    expect(src).toContain("paymentsRows >= paymentsExpected");
    expect(src).toContain("payments_expected:");
    expect(src).toContain("payments_in_file:");
  });

  it("التوقع من الجهاز ما يدّعيش التحقق", () => {
    expect(src).toContain("items_expected_verified: itemsExpected > 0");
  });
});
