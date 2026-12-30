import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * **عيب #٣ في `/parties`** (٢٧ ديسمبر ٢٠٢٦، من شاشة لايف): الإجماليات كانت بتقول «غير متاح» على شاشة
 * فيها صفر عملاء، والسطر اللي تحت كان بيتكلم بلغة سجلات («التنزيل ما سجّلش اكتمال…»).
 *
 * التست بيثبّت الجزأين اللي اتصلحوا. العدّادين (مستندات ناقصة مقابل سجلات مستنية ترفع) لسه قرار
 * للمنسّق — الاتنين بيعدّوا حاجات مختلفة، وما اتلمسش.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/parties.tsx"), "utf8");

describe("إجماليات «العملاء»", () => {
  it("مفيش أطراف ولا مستندات ⇒ صفر، مش «غير متاح»", () => {
    expect(SRC).toContain("const nothingToTotal =");
    // الشرط بيتكتب على سطرين لما يطول، فالمطابقة بتسمح بسطر جديد — نفس المعنى بالحرف.
    expect(SRC).toMatch(/const noBalanceFigure =\s*!nothingToTotal &&/);
    // الشرط بيقرا عدد المستندات من نفس المصدر اللي الشاشة بتعرضه
    expect(SRC).toContain("savedRowCounts.data?.invoices");
  });
});

describe("كلام السطر تحت الأرقام", () => {
  it("مش نص الفحص الداخلي", () => {
    expect(SRC).toContain("نسخة الفواتير والسندات اللي على الجهاز لسه ناقصة");
    // الحالة القديمة: `gateReason.detail` كان بيتطبع للمستخدم كما هو
    expect(SRC).not.toContain(": gateReason.detail;");
  });
});
