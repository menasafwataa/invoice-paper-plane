import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ACCOUNTS_PAGE_ROWS, accountsSummaryHtml, accountsSummaryPagesHtml } from "./share";

/**
 * **الأربعة الصغيرة من فحص «احفظ الفواتير والحسابات»** (٣٠ ديسمبر ٢٠٢٦).
 *
 * كلها شاشة وورق — مفيش رقم فلوس بيتغيّر في أي واحدة فيهم:
 * ١. إخفاء اللي رصيدهم صفر في شاشة العملاء والموردين.
 * ٢. طباعة كشف العملاء/الموردين على الطابعة الحرارية (اسم + رصيد) مقسوم ورقات.
 * ٣. زرار «كلّم المطور» بواتساب في الدعم الفني.
 * ٤. استعلام السعر: المورد والتاريخ والسعر في صف واحد.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

const section = (title: string, count: number) => ({
  title,
  balanceLabel: "المستحق على العميل",
  rows: Array.from({ length: count }, (_, i) => ({ name: `عميل-${i + 1}-`, phone: null, balance: i + 1 })),
});

describe("كشف الحسابات على ورق حراري", () => {
  it("الكشف القصير ورقة واحدة زي الأول", () => {
    const sections = [section("العملاء", 5)];
    expect(accountsSummaryPagesHtml("متجري", sections, "ج.م")).toEqual([
      accountsSummaryHtml("متجري", sections, "ج.م"),
    ]);
  });

  it("الكشف الطويل بيتقسم ورقات، وكل صف بيطلع مرة واحدة بالظبط", () => {
    const count = ACCOUNTS_PAGE_ROWS * 2 + 3;
    const pages = accountsSummaryPagesHtml("متجري", [section("العملاء", count)], "ج.م");
    expect(pages.length).toBe(3);
    const all = pages.join("");
    for (let i = 1; i <= count; i++) {
      expect(all.split(`عميل-${i}-</td>`).length - 1).toBe(1);
    }
  });

  it("كل ورقة بعنوانها ورقم صفحتها، والإجمالي على آخر ورقة بس", () => {
    const pages = accountsSummaryPagesHtml("متجري", [section("العملاء", ACCOUNTS_PAGE_ROWS + 1)], "ج.م");
    expect(pages.length).toBe(2);
    for (const page of pages) {
      expect(page).toContain("كشف الحسابات");
      expect(page).toContain("صفحة");
    }
    expect(pages[1]).toContain("تابع");
    expect(pages[0]).not.toContain("الإجمالي");
    expect(pages[1]).toContain("الإجمالي");
  });

  it("الورقة المطبوعة فيها الاسم والرصيد بس", () => {
    const page = accountsSummaryPagesHtml("متجري", [section("العملاء", 2)], "ج.م")[0] ?? "";
    expect(page).toContain("الاسم");
    expect(page).toContain("الرصيد");
    expect(page).not.toContain("الهاتف");
  });
});

describe("إخفاء اللي رصيدهم صفر", () => {
  const parties = read("src/routes/_authenticated/parties.tsx");

  it("بيخفي الصفوف من الشاشة، مش من الكشف المطبوع بس", () => {
    expect(parties).toContain("إخفاء اللي رصيدهم صفر");
    expect(parties).toContain("hideZero && !noBalanceFigure ? picked.filter");
    expect(parties).toContain("Math.abs(balanceById.get(p.id) ?? 0) > 0.004");
  });

  it("ما بيشتغلش والأرصدة لسه مش محسوبة (كل رصيد = ٠ ساعتها)", () => {
    expect(parties).toContain("disabled={noBalanceFigure}");
    expect(parties).toContain("بيشتغل لما الأرصدة تتحسب");
  });

  it("الكشف بيتطبع ورقات على الحراري", () => {
    expect(parties).toContain("printDocPages(accountsSummaryPagesHtml(");
    expect(read("src/routes/_authenticated/accounts.tsx")).toContain("printDocPages(accountsSummaryPagesHtml(");
  });
});

describe("كلّم المطور", () => {
  const settings = read("src/routes/_authenticated/settings.tsx");

  it("زرار في الدعم الفني بيفتح واتساب على رقم المطور", () => {
    expect(settings).toContain('const SUPPORT_WHATSAPP = "+201227525066";');
    expect(settings).toContain('{t("كلّم المطور")}');
    expect(settings).toContain("openWhatsapp(");
  });

  it("الرسالة الجاهزة فيها رقم النسخة اللي على الموبايل", () => {
    expect(settings).toContain("نسخة {v}");
    expect(settings).toContain("APP_VERSION_NAME");
  });
});

describe("استعلام السعر", () => {
  const invoices = read("src/routes/_authenticated/invoices.tsx");

  it("المورد والتاريخ والسعر في صف واحد، والاسم الناقص بيتقال", () => {
    expect(invoices).toContain('t("مورد غير معروف")');
    expect(invoices).toContain('t("تاريخ غير معروف")');
    expect(invoices).toContain('grid-cols-[minmax(0,1fr)_auto]');
  });
});
