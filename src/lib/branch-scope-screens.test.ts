import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { companyBalanceNote } from "./branch-scope";
import { stripComments } from "@/test/strip-comments";

/**
 * الشاشات اللي بتعرض فلوس أو مخزون من حاجات مربوطة بفرع (فواتير، مدفوعات، مصروفات، مخزون) لازم
 * تقول الفرع اللي الأرقام دي بتاعته، وتكون أرقامها فعلًا لنفس الفرع. الشاشة اللي بتقول «الفرع:
 * المعادي» فوق رقم الشركة كلها بتخلي نفس الرقم يبان مختلف بين شاشتين من غير سبب — وده أسوأ عيب
 * في البرنامج (مينا، ١٧ ديسمبر ٢٠٢٦).
 *
 * في حالتين بس الشاشة بتعرض إجمالي الشركة عن قصد: رصيد العميل وأعمار ديونه (العميل مشترك بين
 * الفروع، فرصيده واحد في كل فرع)، وسجل النشاط. دول بيسموا النطاق «كل الفروع» بنفس الصياغة.
 */
const read = (p: string) => readFileSync(p, "utf8");

describe("نطاق الفرع على شاشات الفلوس والمخزون", () => {
  it("المخزون بيعرض رفوف الفرع، والأرقام والمطبوعات كلها من نفس الرفوف", () => {
    const src = read("src/routes/_authenticated/inventory.tsx");
    expect(src).toContain("useInventoryRows(shownView)");
    expect(src).toContain("<BranchLine view={shownView} />");
    expect(src).toContain("<BranchChoiceChips");
    // كل رقم على الشاشة بيتحسب من shownProducts، مش من كمية الشركة.
    expect(src).toContain("shownProducts.reduce");
    // العدّاد نفسه بقى من نفس الدالة (بند ٢٧)، مش حساب مكتوب جوه الشاشة.
    expect(src).not.toContain("stockAlertCounts(");
  });

  it("ترتيب الأصناف بالأرباح بيتفلتر على الفرع", () => {
    const src = read("src/routes/_authenticated/profit-rank.tsx");
    expect(src).toContain("filterByBranch");
    expect(src).toContain("<BranchLine");
  });

  it("التحصيلات وأعمار الديون أرقامها للشركة كلها، والسطر بيقول كده", () => {
    const src = read("src/routes/_authenticated/collections.tsx");
    expect(src).toContain('scope="company"');
    expect(stripComments(src)).not.toContain("filterByBranch");
  });

  it("فاتورة جديدة ما بتسحبش مخزون من فرع تاني", () => {
    const src = read("src/routes/_authenticated/new-invoice.tsx");
    expect(src).toContain("branchWarehouses");
    expect(src).toContain("branchWarehouses.map");
  });

  // المرحلة ب: الشيكات وعروض الأسعار والزيارات وفحص الأرصدة والأصناف بدون تكلفة شغل فرع،
  // والعهد وسجل النشاط وحركة الصنف وكشف الحساب أرقامها للشركة كلها بتقول كده صريح.
  for (const path of [
    "src/routes/_authenticated/cheques.tsx",
    "src/routes/_authenticated/quotations.tsx",
    "src/routes/_authenticated/visits.tsx",
    "src/routes/_authenticated/balance-audit.tsx",
    "src/routes/_authenticated/uncosted.tsx",
  ]) {
    it(`${path} بيتفلتر على الفرع`, () => {
      const src = read(path);
      expect(src).toContain("useBranchView");
      expect(src).toContain("filterByBranch");
      expect(src).toContain("<BranchLine");
    });
  }

  for (const path of [
    "src/routes/_authenticated/custody.tsx",
    "src/routes/_authenticated/activity.tsx",
    "src/routes/_authenticated/product-movement.tsx",
    "src/routes/_authenticated/statement.$kind.$id.tsx",
  ]) {
    it(`${path} بيقول إن أرقامه للشركة كلها`, () => {
      const src = read(path);
      expect(src).toContain('scope="company"');
      expect(stripComments(src)).not.toContain("filterByBranch");
    });
  }

  it("المندوب ما بيقدرش يبدّل فرع من شاشة الشركات", () => {
    const src = read("src/routes/_authenticated/companies.tsx");
    expect(src).toContain('c.role !== "rep"');
  });
});
/**
 * **كشف حساب المورد مكتوب فيه «رصيد العميل»** (٢٠ ديسمبر ٢٠٢٦): `BranchLine` كان بيستخدم نص
 * افتراضي واحد للاتنين، فكشف المورد كان بيقول «رصيد العميل واحد في كل الفروع».
 */
describe("نص «الشركة كلها» على كشف الحساب", () => {
  it("كشف المورد بيتكلم عن المورد، وكشف العميل عن العميل", () => {
    const supplier = companyBalanceNote("suppliers");
    expect(supplier).toContain("رصيد المورد");
    expect(supplier).not.toContain("العميل");
    const customer = companyBalanceNote("customers");
    expect(customer).toContain("رصيد العميل");
    expect(customer).not.toContain("المورد");
  });

  it("شاشة الكشف والتحصيلات بيمرّروا نوع الحساب للسطر", () => {
    const statement = read("src/routes/_authenticated/statement.$kind.$id.tsx");
    expect(statement).toContain('scope="company"');
    expect(statement).toMatch(/<BranchLine[^>]*kind=\{kind\}/);
    const collections = read("src/routes/_authenticated/collections.tsx");
    expect(collections).toMatch(/<BranchLine[^>]*scope="company"[^>]*kind=\{kind\}/);
  });

  it("السطر من غير نوع ما يقولش «رصيد العميل»", () => {
    expect(companyBalanceNote()).toBe("الأرقام دي للشركة كلها.");
    expect(companyBalanceNote()).not.toContain("العميل");
    expect(companyBalanceNote()).not.toContain("المورد");
  });
});
