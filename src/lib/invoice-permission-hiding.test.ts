import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **الصلاحية المقفولة بتخفي الجزء، مش بس تقفل الشاشة** (١٩ ديسمبر ٢٠٢٦).
 *
 * على شاشة الحسابات الصلاحية كانت مرفوضة صح، بس جوه تفاصيل الفاتورة: كارت «حساب العميل» كان لسه
 * بيعرض الافتتاحي والرصيد بعد الفاتورة (من نسخة الجهاز)، وزرّي «تعديل الفاتورة» و«حذف» لسه ظاهرين
 * مع إن «تعديل وحذف الفواتير» مقفولة. **زر ظاهر ومش شغال بيوهم المندوب إنه يقدر.**
 *
 * أرقام الفاتورة نفسها (٢١٠ · مدفوع ١٠٠ · باقي ١١٠) **مش أرصدة** — دي تفضل ظاهرة.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");

describe("إخفاء التابع للصلاحية المقفولة في تفاصيل الفاتورة", () => {
  it("الشاشة بتقرا الصلاحيتين", () => {
    expect(SRC).toContain('useAllowed("party_balances")');
    expect(SRC).toContain('useAllowed("invoice_edit_delete")');
  });

  it("كارت حساب العميل محكوم بـcanSeeBalances", () => {
    expect(SRC).toContain("{canSeeBalances && (bal ? (");
  });

  it("زر التعديل وزر الحذف محكومين بـcanEditDelete", () => {
    expect(SRC).toContain("{canEditDelete && !hasReturns && (");
    expect(SRC).toContain("{canEditDelete && (\n            <Button variant=\"destructive\"");
  });

  it("الشريط السفلي بيقلّ عدد أعمدته لما زر الحذف يختفي", () => {
    // الشريط اتغيّر ٢٠ ديسمبر ٢٠٢٦ (قرار مينا): «تعديل» بقى أول زرار فيه بدل ما يكون فوق، فبقى
    // ٦ أزرار بصلاحية الحذف و٥ من غيرها — ٣ أعمدة في الحالتين. اللي بيتأكد زي ما هو: العمود
    // الزيادة بيتشال لما الزر يختفي، عشان الشريط ما يبقاش فيه خانة فاضية.
    expect(SRC).toContain('canEditDelete ? "grid-cols-3" : "grid-cols-4"');
  });

  it("أرقام الفاتورة نفسها لسه ظاهرة (مش أرصدة)", () => {
    // «قيمة الفاتورة» و«المدفوع» و«الباقي من الفاتورة» جوه كارت الحساب — لكن ملخص الفاتورة فوق
    // (الصافي/المدفوع) مستقل ومالوش علاقة بالصلاحية.
    expect(SRC).toContain('{!refund && <Line label={t("المدفوع")}');
  });
});
