import { beforeEach, describe, expect, it } from "vitest";
import { bothListsComplete, bothListsCompleteSameVersion, markCovers, noteFetchResult, readCompleteMark, saveCompleteMark, type CompleteMark, countProvesCopyComplete, serverSummaryAllowed, serverSummaryTotals } from "./list-completeness";

const base = { companyId: "co", branchId: "br", dataVersion: "e1" };
const mark = (over: Partial<CompleteMark> = {}): CompleteMark => ({ list: "invoices", ...base, rows: 10, windowed: false, at: 1, ...over });

beforeEach(() => localStorage.clear());

describe("علامة اكتمال القايمة", () => {
  it("مكتملة بنفس النطاق والنسخة والعدد: مقبولة", () => {
    expect(markCovers(mark(), { list: "invoices", ...base, rows: 10 })).toBe(true);
  });
  it("نافذة زمنية مش كاملة حتى لو العدد طابق", () => {
    expect(markCovers(mark({ windowed: true }), { list: "invoices", ...base, rows: 10 })).toBe(false);
  });
  it("نسخة بيانات قديمة مش كاملة", () => {
    expect(markCovers(mark(), { list: "invoices", ...base, dataVersion: "e2", rows: 10 })).toBe(false);
  });
  it("علامة قايمة تانية ما تنفعش للقايمة دي", () => {
    expect(markCovers(mark({ list: "payments" }), { list: "invoices", ...base, rows: 10 })).toBe(false);
  });
  it("فرع مختلف أو شركة مختلفة: مرفوضة", () => {
    expect(markCovers(mark(), { list: "invoices", ...base, branchId: "br2", rows: 10 })).toBe(false);
    expect(markCovers(mark(), { list: "invoices", ...base, companyId: "co2", rows: 10 })).toBe(false);
  });
  it("عدد الصفوف اللي على الجهاز أقل من اللي اتسجل: مش كاملة", () => {
    expect(markCovers(mark(), { list: "invoices", ...base, rows: 9 })).toBe(false);
  });
  it("القايمتين كاملين بس لما الاتنين مطابقين", () => {
    const s = { userId: "u", ...base, invoicesRows: 10, paymentsRows: 4 };
    saveCompleteMark("u", mark({ list: "invoices", rows: 10 }));
    expect(bothListsComplete(s)).toBe(false);
    saveCompleteMark("u", mark({ list: "payments", rows: 4 }));
    expect(bothListsComplete(s)).toBe(true);
  });
  it("تحديث متقاطع ما يخلطش القايمتين: سندات اتحدّثت لوحدها", () => {
    saveCompleteMark("u", mark({ list: "invoices", rows: 10 }));
    saveCompleteMark("u", mark({ list: "payments", rows: 5 }));
    expect(bothListsComplete({ userId: "u", ...base, invoicesRows: 10, paymentsRows: 4 })).toBe(false);
  });
});

describe("العلامة مربوطة بالقيمة نفسها", () => {
  it("نسخة أقصر بتتمسح علامتها وما بتورثش علامة أكبر", () => {
    saveCompleteMark("u", { list: "invoices", companyId: "co", branchId: "br", dataVersion: "e1", rows: 10, windowed: false, at: 1 });
    noteFetchResult("u", { list: "invoices", companyId: "co", branchId: "br", dataVersion: "e1", rows: 10, windowed: false, at: 1 }, false);
    expect(readCompleteMark("u", "invoices")).toBeNull();
  });

  it("القايمتين بنسختين مختلفتين ما يتقبلوش", () => {
    saveCompleteMark("u", { list: "invoices", companyId: "co", branchId: "br", dataVersion: "e1", rows: 10, windowed: false, at: 1 });
    saveCompleteMark("u", { list: "payments", companyId: "co", branchId: "br", dataVersion: "e2", rows: 4, windowed: false, at: 1 });
    expect(bothListsCompleteSameVersion({ userId: "u", companyId: "co", branchId: "br", invoicesRows: 10, paymentsRows: 4 })).toBe(false);
  });

  it("نفس النسخة والنطاق والأعداد: مقبول", () => {
    saveCompleteMark("u", { list: "invoices", companyId: "co", branchId: "br", dataVersion: "e1", rows: 10, windowed: false, at: 1 });
    saveCompleteMark("u", { list: "payments", companyId: "co", branchId: "br", dataVersion: "e1", rows: 4, windowed: false, at: 1 });
    expect(bothListsCompleteSameVersion({ userId: "u", companyId: "co", branchId: "br", invoicesRows: 10, paymentsRows: 4 })).toBe(true);
  });
});

describe("عدّاد السيرفر بيثبت إن نسخة الجهاز كاملة", () => {
  const base = { rows: 2000, serverCount: 2000, dataVersion: "2026-12-10T00:00:00.000Z", scopeMatches: true, windowed: false };

  it("العدّاد مطابق والنسخة واحدة: كاملة", () => {
    expect(countProvesCopyComplete(base)).toBe(true);
  });
  it("العدّاد أكبر من اللي على الجهاز: ناقصة", () => {
    expect(countProvesCopyComplete({ ...base, serverCount: 2003 })).toBe(false);
  });
  it("العدّاد أصغر: النسخة فيها صفوف متمسوحة", () => {
    expect(countProvesCopyComplete({ ...base, serverCount: 1990 })).toBe(false);
  });
  it("نسخة بيانات مختلفة: مفيش دليل", () => {
    expect(countProvesCopyComplete({ ...base, scopeMatches: false })).toBe(false);
  });
  it("مفيش نسخة بيانات معروفة: مفيش دليل", () => {
    expect(countProvesCopyComplete({ ...base, dataVersion: "" })).toBe(false);
  });
  it("قراءة نافذة أو حد أقصى: مش كاملة", () => {
    expect(countProvesCopyComplete({ ...base, windowed: true })).toBe(false);
  });
  it("مفيش عدّاد (السؤال فشل): مفيش دليل", () => {
    expect(countProvesCopyComplete({ ...base, serverCount: null })).toBe(false);
  });
  it("جهاز فاضي: مفيش دليل", () => {
    expect(countProvesCopyComplete({ ...base, rows: 0, serverCount: 0 })).toBe(false);
  });
});

describe("علامة من نسخة بيانات قديمة ما بتمنحش ثقة", () => {
  it("النسخة اللي في الجلسة مختلفة عن العلامة", () => {
    expect(bothListsCompleteSameVersion({
      userId: "u1", companyId: "c1", branchId: null, invoicesRows: 2, paymentsRows: 1,
      dataVersion: "2026-12-15T01:36:20.000Z",
    })).toBe(false);
  });
});

describe("ملخص السيرفر لمين", () => {
  const base = { role: "owner", branchId: null as string | null, localTrusted: false };
  it("مالك على كل الفروع: يتعرض", () => expect(serverSummaryAllowed(base)).toBe(true));
  it("مدير على كل الفروع: يتعرض", () => expect(serverSummaryAllowed({ ...base, role: "manager" })).toBe(true));
  it("مندوب: ما يتعرضش", () => expect(serverSummaryAllowed({ ...base, role: "rep" })).toBe(false));
  it("فرع محدد: ما يتعرضش (مفيش مصدر بنطاق فرع)", () => expect(serverSummaryAllowed({ ...base, branchId: "br-1" })).toBe(false));
  it("نطاق مجهول: ما يتعرضش", () => expect(serverSummaryAllowed({ ...base, role: null })).toBe(false));
  it("الأرقام المحلية موثوقة: ما يتعرضش", () => expect(serverSummaryAllowed({ ...base, localTrusted: true })).toBe(false));
});

describe("إجماليات ملخص السيرفر", () => {
  it("الصافي = موردين − عملاء", () => {
    const t = serverSummaryTotals([
      { party_type: "customer", balance: 100 },
      { party_type: "customer", balance: 50.5 },
      { party_type: "supplier", balance: 30 },
    ]);
    expect(t).toEqual({ customers: 150.5, suppliers: 30, net: -120.5, parties: 3 });
  });
});
