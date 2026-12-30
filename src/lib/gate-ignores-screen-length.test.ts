import { beforeEach, describe, expect, it } from "vitest";
import { figuresGateReason, saveCompleteMark, type CompleteMark } from "./list-completeness";

/**
 * «غير متاح» أونلاين وأوفلاين شغال (مينا، 16 ديسمبر).
 *
 * البوابة كانت بتقارن عدد صفوف **الشاشة** بعدد صفوف العلامة. جهاز شايل النسخة كاملة (٣٨٩٧) واللي
 * معروض منه صفحة (٢٠٠٠) كان بيفشل الفحص أونلاين، وأوفلاين (الشاشة بتقرا النسخة كلها) بيعدّي.
 * القرار: الفحص يقارن **المحفوظ على الجهاز** بعدد السيرفر وقت التنزيل، والطابور مستثنى،
 * و«غير متاح» تفضل بس لما النسخة المحفوظة نفسها أقل من عدّاد السيرفر.
 */
const uid = "u1";
const co = "co-1";
const version = "v-2026-12-16";

const mark = (list: "invoices" | "payments", rows: number): CompleteMark => ({
  list,
  companyId: co,
  branchId: null,
  dataVersion: version,
  rows,
  windowed: false,
  proof: "count",
  at: Date.now(),
});

beforeEach(() => {
  localStorage.clear();
  saveCompleteMark(uid, mark("invoices", 3897));
  saveCompleteMark(uid, mark("payments", 3897));
});

const base = { userId: uid, companyId: co, branchId: null, dataVersion: version };

describe("بوابة الأرقام: النسخة المحفوظة هي المرجع", () => {
  it("شاشة بتعرض ٢٠٠٠ والنسخة المحفوظة ٣٨٩٧: الأرقام متاحة (كانت «غير متاح»)", () => {
    const r = figuresGateReason({ ...base, invoicesRows: 2000, paymentsRows: 2000, savedRows: { invoices: 3897, payments: 3897 } });
    expect(r.code === "ok" || r.code === "ok-device").toBe(true);
  });

  it("من غير ما نعرف المحفوظ: القايمة الأقصر من العلامة مش سبب رفض", () => {
    const r = figuresGateReason({ ...base, invoicesRows: 2000, paymentsRows: 3897 });
    expect(r.code === "ok" || r.code === "ok-device").toBe(true);
  });

  it("النسخة المحفوظة نفسها أقل من عدّاد السيرفر: «غير متاح»", () => {
    const r = figuresGateReason({ ...base, invoicesRows: 2000, paymentsRows: 3897, savedRows: { invoices: 2000, payments: 3897 } });
    expect(r.code).toBe("rows");
  });

  /**
   * **الأكتر من العلامة مش نقص** (قاعدة ٢٣ ديسمبر ٢٠٢٦، `4b54c712`): الفحص بقى `if (want < m.rows)`
   * بعد ما كان `!==`. الجهاز بيكتب فواتير وسندات محليًا والعلامة بتتكتب بعد كده، فـ«المحفوظ ٤٠٠٠
   * والعلامة ٣٨٩٧» هي الحالة الطبيعية — والتحذير مكانه لما **الجهاز أقل** من العلامة بس.
   * التست ده كان مكتوب ١٦ ديسمبر على القاعدة القديمة (`17efa6e0`) وفضل أحمر بعد التغيير.
   */
  it("المحفوظ أكتر من العلامة: مش نقص (الأكتر من العلامة مش نقص)", () => {
    const r = figuresGateReason({ ...base, invoicesRows: 4000, paymentsRows: 3897, savedRows: { invoices: 4000, payments: 3897 } });
    expect(r.code === "ok" || r.code === "ok-device").toBe(true);
  });
});
