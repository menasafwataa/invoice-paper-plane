import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **«تعدد المستخدمين والمناديب» ميزة مدفوعة — والقفل في كل مساراتها** (١٩ ديسمبر ٢٠٢٦).
 *
 * القفل كان على `TeamSection` بس، و`permissions.tsx` (مسار تاني لنفس الميزة) كان مفتوح على طول:
 * المالك على حساب مجاني بيضيف مستخدم ويطلّع كود انضمام، والفريق كله بيتجهّز بكود مش هيتقبل بعدين
 * لأن شاشة الانضمام نفسها مقفولة.
 *
 * الحارس بيتأكد إن التلات نقاط موجودة: الزر · مسار الحفظ · عرض الكود.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/permissions.tsx"), "utf8");

describe("بوابة الميزة المدفوعة في شاشة الصلاحيات", () => {
  it("القرار جاي من مكان واحد (canManageTeam)", () => {
    expect(SRC).toContain("canManageTeam()");
  });

  it("زر «إضافة مستخدم» بديله كارت التفعيل لما تكون مقفولة", () => {
    expect(SRC).toContain("{teamAllowed ? (");
    expect(SRC).toContain('<LockedFeature feature="multiUser" />');
  });

  it("مسار الحفظ بيسأل تاني — مش الزر بس", () => {
    expect(SRC).toContain("if (!canManageTeam()) {");
    expect(SRC).toContain("إضافة مستخدمين ميزة مدفوعة (50 ج/شهر)");
  });

  it("كود الانضمام ما بيتعرضش من غير تفعيل", () => {
    expect(SRC).toContain("{teamAllowed && <div className=\"mt-2 flex items-center gap-2 rounded-lg bg-secondary p-2\">");
  });

  it("وصول الشاشة لحالة الإضافة بالحالة ما بيفتحهاش", () => {
    expect(SRC).toContain('if (view.k === "add" || view.k === "add-perms") {');
    expect(SRC).toContain("if (!teamAllowed) {");
  });
});
