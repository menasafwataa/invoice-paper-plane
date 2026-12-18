/**
 * أربع حالات فشل كانت بتتبلع بصمت، والاختبار ده بيمنع رجوعها (P71):
 *  ١. استيراد بنود فاتورة قديمة في فاتورة جديدة — الزرار يتداس وما يحصلش حاجة.
 *  ٢. آخر أسعار المورد ما وصلتش — الفاتورة تفتح بسعر قديم ومحدش يقول.
 *  ٣. تفصيل طرق الدفع ما اترفعش — الفاتورة تتحفظ والتفصيل يضيع بلا كلمة.
 *  ٤. نسخ الحساب مش ظاهرة — الشاشة تعرض نسخ الجهاز كأنها كل النسخ.
 *
 * الاختبار بيقرا المصدر: الرسائل دي في JSX/معالجات، ومحاكاة الانهيار كاملة محتاجة جهاز.
 * القاعدة اللي بيحميها: أي فشل المستخدم بيشوف نتيجته لازم يسمع عنه.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const NEW_INVOICE = read("src/routes/_authenticated/new-invoice.tsx");
const ROUTE = read("src/routes/_authenticated/route.tsx");
const BACKUP = read("src/routes/_authenticated/backup.tsx");

const blockAround = (src: string, anchor: string, before = 400, after = 900) => {
  const i = src.indexOf(anchor);
  expect(i, `مش لاقي «${anchor}»`).toBeGreaterThan(-1);
  return src.slice(Math.max(0, i - before), i + after);
};

describe("فشل بيبان للمستخدم مش بيتبلع", () => {
  it("استيراد بنود فاتورة قديمة: فشل القراءة بيقول رسالة", () => {
    const b = blockAround(NEW_INVOICE, "const importFrom = async");
    expect(b).toContain("toast.error");
    expect(b).not.toMatch(/catch\s*\{\s*\n\s*return;\s*\n\s*\}/);
  });

  it("آخر أسعار المورد: الفشل بيطلع تحذير، مش بيرجع [] وخلاص", () => {
    expect(NEW_INVOICE).toContain("pickedLinesFailed");
    const b = blockAround(NEW_INVOICE, "pickedLinesFailed", 100, 900);
    expect(b).toContain("toast.warning");
    expect(b).toContain("آخر أسعار");
  });

  it("تفصيل طرق الدفع: كل فشل بيتسجل، والملخص بيطلع للمستخدم", () => {
    const adds = ROUTE.match(/splitFailed\.add\(/g) ?? [];
    expect(adds.length).toBeGreaterThanOrEqual(2);
    const b = blockAround(ROUTE, "splitFailed.size > 0", 200, 500);
    expect(b).toContain("toast.warning");
    expect(b).toContain("تفصيل طرق الدفع");
  });

  it("نسخ الحساب: لما ما توصلش، الشاشة بتقول", () => {
    expect(BACKUP).toContain("setCloudMissing(true)");
    expect(BACKUP).toContain("setCloudMissing(false)");
    const b = blockAround(BACKUP, "{cloudMissing && (", 100, 400);
    expect(b).toContain("نسخ الحساب مش ظاهرة");
  });
});
