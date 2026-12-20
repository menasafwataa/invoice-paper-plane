import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  bothListsCompleteSameVersion,
  COMPANY_WIDE_BRANCH,
  figuresGateReason,
  proofOutcome,
  saveCompleteMark,
} from "./list-completeness";
import { devicePartyBalancesForServer } from "./party-balances";
import { stripComments } from "@/test/strip-comments";

/**
 * بوابة الأرصدة على شاشة العملاء: مينا شاف كل صف مكتوب تحته «الرصيد غير متاح» والإجماليات التلاتة
 * «غير متاح» بعد تنزيل ناجح. الأسباب كانت أربعة في بوابة واحدة:
 *
 *  أ) المقارنة كانت بتسأل السيرفر بـ`party_balances` (من غير الرصيد الافتتاحي) والجهاز بيحسب
 *     بالافتتاحي — أي طرف عنده افتتاحي بيفشّل الدليل دايمًا.
 *  ب) أي فشل شبكي أو مهلة ٨ ثواني كان بيتحوّل «مش عارف» لـ«مش موثوق» ويمسح العلامة.
 *  ج) العلامة كانت بتتكتب بفرع الشاشة، والقوايم نفسها للشركة كلها.
 *  د) الرفض كان بيقول «غير متاح» وبس، من غير ما يقول أي شرط فشل ولا بأي أرقام.
 */
const DATA = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");
const PARTIES = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/parties.tsx"), "utf8");

const scope = {
  userId: "u-1",
  companyId: "c-1",
  branchId: COMPANY_WIDE_BRANCH,
  dataVersion: "e-1",
  invoicesRows: 9_300,
  paymentsRows: 3_892,
};

const mark = (list: "invoices" | "payments", over: Record<string, unknown> = {}) => ({
  list,
  companyId: "c-1",
  branchId: COMPANY_WIDE_BRANCH,
  dataVersion: "e-1",
  rows: list === "invoices" ? 9_300 : 3_892,
  windowed: false,
  at: Date.now(),
  ...over,
});

beforeEach(() => localStorage.clear());

describe("سبب رفض الرصيد", () => {
  it("مفيش علامة: بيقول أي قايمة ناقصة", () => {
    saveCompleteMark("u-1", mark("invoices") as never);
    const r = figuresGateReason(scope);
    expect(r.code).toBe("missing-mark");
    expect(r.detail).toContain("سندات");
  });

  it("العدد مختلف: بيقول الرقمين بالظبط", () => {
    saveCompleteMark("u-1", mark("invoices") as never);
    saveCompleteMark("u-1", mark("payments", { rows: 3_800 }) as never);
    const r = figuresGateReason(scope);
    expect(r.code).toBe("rows");
    expect(r.detail).toContain("3,800");
    expect(r.detail).toContain("3,892");
  });

  it("نسخة بيانات مختلفة، وفرع مختلف، ونافذة جزئية: كل واحد باسمه", () => {
    saveCompleteMark("u-1", mark("invoices", { dataVersion: "e-0" }) as never);
    saveCompleteMark("u-1", mark("payments", { dataVersion: "e-0" }) as never);
    // نسخة جلسة مختلفة مش رفض: الرقم من الجهاز، والصفوف هي الحكم.
    expect(figuresGateReason(scope).code).toBe("ok-device");
    expect(figuresGateReason({ ...scope, dataVersion: "e-0" }).code).toBe("ok");
    // لكن الفواتير والسندات من نسختين مختلفتين تفضل رفض.
    saveCompleteMark("u-1", mark("payments", { dataVersion: "e-9" }) as never);
    expect(figuresGateReason(scope).code).toBe("version-mismatch");
    localStorage.clear();
    saveCompleteMark("u-1", mark("invoices", { companyId: "c-2" }) as never);
    saveCompleteMark("u-1", mark("payments") as never);
    expect(figuresGateReason(scope).code).toBe("company");
    localStorage.clear();
    saveCompleteMark("u-1", mark("invoices", { branchId: "b-1" }) as never);
    saveCompleteMark("u-1", mark("payments") as never);
    expect(figuresGateReason(scope).code).toBe("branch");
    localStorage.clear();
    saveCompleteMark("u-1", mark("invoices", { windowed: true }) as never);
    saveCompleteMark("u-1", mark("payments") as never);
    expect(figuresGateReason(scope).code).toBe("windowed");
  });

  it("العلامتين سليمين: ok", () => {
    saveCompleteMark("u-1", mark("invoices") as never);
    saveCompleteMark("u-1", mark("payments") as never);
    expect(figuresGateReason(scope).code).toBe("ok");
  });
});

describe("حكم مقارنة الأرصدة: تلات حالات مش اتنين", () => {
  it("خطأ شبكة أو مهلة = مش عارف، مش رفض", () => {
    expect(proofOutcome({ error: { message: "timeout" }, data: null, disagreements: 0 })).toBe("unknown");
    expect(proofOutcome({ error: null, data: "not an array", disagreements: 0 })).toBe("unknown");
  });

  it("فرق مؤكد = رفض، وتطابق = دليل", () => {
    expect(proofOutcome({ error: null, data: [], disagreements: 2 })).toBe("mismatch");
    expect(proofOutcome({ error: null, data: [], disagreements: 0 })).toBe("match");
  });

  it("الكود ما بيمسحش العلامة غير لما الحكم مؤكد", () => {
    expect(DATA).toContain('if (proof.outcome === "mismatch") {');
    expect(stripComments(DATA)).not.toContain("if (!(await copyMatchesServerBalances())) {");
  });
});

describe("نفس المصدر على الطرفين", () => {
  it("السيرفر من غير الافتتاحي = الجهاز من غير الافتتاحي", () => {
    const parties = [{ id: "c1", opening_balance: 500 }];
    const withOpening = devicePartyBalancesForServer({
      customers: parties,
      suppliers: [],
      invoices: [],
      payments: [],
      serverIncludesOpening: true,
    });
    const without = devicePartyBalancesForServer({
      customers: parties,
      suppliers: [],
      invoices: [],
      payments: [],
      serverIncludesOpening: false,
    });
    expect(withOpening.get("customer:c1")).toBe(500);
    expect(without.get("customer:c1")).toBe(0);
  });

  it("البوابة بتسأل party_balances_full الأول، وبترجع للقديمة بس لو مش موجودة", () => {
    const start = DATA.indexOf("async function copyMatchesServerBalances");
    const body = DATA.slice(start, start + 2200);
    expect(body).toContain('"party_balances_full"');
    expect(body.indexOf('"party_balances_full"')).toBeLessThan(body.indexOf('"party_balances"'));
    expect(body).toContain("missingFunction");
  });
});

describe("نطاق العلامة", () => {
  it("العلامة بتتكتب بنطاق الشركة، مش بفرع الشاشة", () => {
    expect(DATA).toContain("branchId: COMPANY_WIDE_BRANCH,");
    expect(PARTIES).toContain("branchId: COMPANY_WIDE_BRANCH,");
  });
});

describe("سبب الرفض على الشاشة", () => {
  it("الشاشة بتعرض السبب والأرقام، مش كلمة «غير متاح» بس", () => {
    expect(PARTIES).toContain("figuresGateReason(");
    expect(PARTIES).toContain("gateReason.detail");
  });
});

describe("القراءة المحلية: الشبكة مش شرط للعرض", () => {
  it("علامة من غير نسخة بيانات، وصفوفها مطابقة للجهاز: الرقم بيتعرض من الجهاز", () => {
    // ده الجهاز اللي مفتوح من غير نت: مفيش نسخة بيانات مقروءة في الجلسة، والعلامة اتكتبت قبل كده.
    saveCompleteMark("u-1", mark("invoices", { dataVersion: "" }) as never);
    saveCompleteMark("u-1", mark("payments", { dataVersion: "" }) as never);
    const r = figuresGateReason({ ...scope, dataVersion: "" });
    expect(r.code).toBe("ok-device");
    expect(r.detail).toContain("الجهاز");
  });

  it("نسخة الجلسة مختلفة عن العلامة والصفوف مطابقة: برضه من الجهاز، مش «غير متاح»", () => {
    saveCompleteMark("u-1", mark("invoices", { dataVersion: "e-old" }) as never);
    saveCompleteMark("u-1", mark("payments", { dataVersion: "e-old" }) as never);
    expect(figuresGateReason(scope).code).toBe("ok-device");
  });

  /**
   * الصفوف المختلفة تفضل رفض — بس المقارنة بقت على **المحفوظ على الجهاز** مش المعروض على الشاشة.
   *
   * البوابة اتغيّرت ١٦ ديسمبر بعد شكوى مينا («من غير نت شغال، ولو النت مفتوح بيقول رصيد غير متاح»):
   * الشاشة ممكن تكون بتعرض صفحة من قايمة كاملة، فطول اللي على الشاشة مش دليل نقص. اللي بيتحاكم هو
   * `savedRows` — عدد الصفوف المنزّلة على الجهاز.
   */
  it("الصفوف المحفوظة الأقل من العلامة ترفض: النسخة ناقصة فعلاً", () => {
    saveCompleteMark("u-1", mark("invoices", { dataVersion: "" }) as never);
    saveCompleteMark("u-1", mark("payments", { dataVersion: "" }) as never);
    expect(
      figuresGateReason({
        ...scope,
        dataVersion: "",
        invoicesRows: 9_000,
        savedRows: { invoices: 9_000, payments: 3_892 },
      }).code,
    ).toBe("rows");
  });

  it("وقايمة كاملة واللي معروض منها صفحة بتعدّي — دي مش نقص", () => {
    saveCompleteMark("u-1", mark("invoices", { dataVersion: "" }) as never);
    saveCompleteMark("u-1", mark("payments", { dataVersion: "" }) as never);
    const reason = figuresGateReason({
      ...scope,
      dataVersion: "",
      invoicesRows: 500,
      savedRows: { invoices: 9_300, payments: 3_892 },
    });
    expect(reason.code).toBe("ok-device");
  });

  it("والشركة والفرع والنافذة الجزئية بتفضل ترفض", () => {
    saveCompleteMark("u-1", mark("invoices", { dataVersion: "", companyId: "c-2" }) as never);
    saveCompleteMark("u-1", mark("payments", { dataVersion: "" }) as never);
    expect(figuresGateReason({ ...scope, dataVersion: "" }).code).toBe("company");
  });

  it("بوابة الشاشة بتقبل ok-device زي ok", () => {
    saveCompleteMark("u-1", mark("invoices", { dataVersion: "" }) as never);
    saveCompleteMark("u-1", mark("payments", { dataVersion: "" }) as never);
    expect(bothListsCompleteSameVersion({ ...scope, dataVersion: "" })).toBe(true);
  });
});
