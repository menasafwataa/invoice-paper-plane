import { describe, expect, it } from "vitest";
import { moneyListsOnDevice, statementRowsForPrint } from "./paper-account";
import { statementHtml, statementPagesHtml } from "./share";
import type { StatementRow } from "./accounting";

/**
 * كشف الحساب لما سندات الطرف مش متقريّة على الجهاز: «الرصيد غير متاح»، مش رقم.
 *
 * نفس باج الورق (فاتورة 10685: 18,934.76 بدل 1,000.02) كان موجود في كشف الحساب كمان: الرصيد
 * النهائي كان `rows.at(-1)?.balance ?? 0`، يعني رقم من الفواتير لوحدها لما السندات ما تتقريش
 * (مني، 14 ديسمبر 2026).
 */

const row = (over: Partial<StatementRow> = {}): StatementRow =>
  ({ date: "2026-12-14T10:00:00Z", label: "فاتورة 10685", debit: 780.02, credit: 0, balance: 1780.04, ...over }) as StatementRow;

const unavailable = "الرصيد غير متاح";

describe("كشف الحساب: الرصيد النهائي", () => {
  it("سندات مش متقريّة ⇒ «الرصيد غير متاح» مش رقم", () => {
    const html = statementHtml("كشف حساب", "محمود فؤاد", statementRowsForPrint([row()], false), null, "ج.م");
    // السطر نفسه بيقول «غير متاح» من غير أي رقم جنبه.
    // **الكشف ما بقاش فيه سطر «الصافي»** (كان موجود لما التست ده اتكتب، والورقة اتغيّرت بعده).
    // اللي بيهم هنا وبيتحقق منه: سطر الرصيد نفسه بيقول «الرصيد غير متاح» من غير أي رقم جنبه.
    expect(html).toContain("الرصيد غير متاح");
    expect(html).not.toMatch(/18,934\.76/);
  });

  it("سندات ناقصة ⇒ مفيش صفوف حركة تتعرض (كل رصيد جنبها هيبقى غلط)", () => {
    expect(statementRowsForPrint([row(), row()], false)).toHaveLength(0);
    expect(statementRowsForPrint([row(), row()], true)).toHaveLength(2);
  });

  it("الرصيد معروف ⇒ الرقم زي ما هو (مش بنمنع الصح)", () => {
    const html = statementHtml("كشف حساب", "محمود فؤاد", [row()], 1780.04, "ج.م");
    expect(html).not.toContain(unavailable);
    expect(html).toMatch(/1,780\.04|1780\.04/);
  });

  it("كشف متعدد الصفحات: «غير متاح» على آخر صفحة بس", () => {
    const rows = [row({ date: "2026-12-01T10:00:00Z", balance: 1000.02 }), row()];
    const pages = statementPagesHtml("كشف حساب", "محمود فؤاد", statementRowsForPrint(rows, false), null, "ج.م", "", null, 1);
    // مفيش صفوف تتعرض لما السندات ناقصة: صفحة واحدة فيها «الرصيد غير متاح».
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain(unavailable);
    expect(pages[0]).not.toMatch(/18,934\.76/);
  });
});

describe("قوايم الفلوس على الجهاز", () => {
  it("أي قايمة ناقصة ⇒ الأرقام غير متاحة (مش صفر)", () => {
    const full = { invoicesLoaded: true, paymentsLoaded: true, invoicesData: [], paymentsData: [] };
    expect(moneyListsOnDevice(full)).toBe(true);
    expect(moneyListsOnDevice({ ...full, invoicesLoaded: false })).toBe(false);
    expect(moneyListsOnDevice({ ...full, paymentsLoaded: false })).toBe(false);
    expect(moneyListsOnDevice({ ...full, invoicesData: undefined })).toBe(false);
    expect(moneyListsOnDevice({ ...full, paymentsData: undefined })).toBe(false);
  });
});
