import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { markServedFromDevice, resetServedCopies, servedCopyOf, servedCopiesSnapshot } from "./offline-cache";

/**
 * **النسخة اللي على الجهاز لازم تقول إنها ناقصة** (عيب ٤٩، ١٩ ديسمبر ٢٠٢٦).
 *
 * الشاشة كانت بتعرف إن قايمة كاملة مش نازلة، ومش بتعرف إن اللي في إيدها نسخة من الجهاز — ولا إن
 * النسخة دي بتغطي جزء من الفترة. تقرير «سنة» على جهاز شايل ٩٠ يوم كان بيطلع رقم أصغر من الحقيقة
 * بنفس الثقة، بلا كلمة واحدة.
 *
 * التست الأول بيقيس العلامة نفسها، والتاني بيقيس إن الشاشات اللي بتطبع فلوس بتقراها فعلًا.
 */

const read = (p: string) => readFileSync(join(process.cwd(), "src", p), "utf8");

beforeEach(() => resetServedCopies());

describe("علامة «ناقصة» على نسخة الجهاز", () => {
  it("النسخة الناقصة بتتقرا ناقصة", () => {
    markServedFromDevice("invoices_lines_since", 1700000000000, { partial: true });
    expect(servedCopyOf("invoices_lines_since")).toEqual({ key: "invoices_lines_since", savedAt: 1700000000000, partial: true });
  });

  it("النسخة الكاملة بتفضل كاملة (نفس الشكل القديم بلا حقل زايد)", () => {
    markServedFromDevice("invoices_lines_since", 1700000000000);
    expect(servedCopyOf("invoices_lines_since")).toEqual({ key: "invoices_lines_since", savedAt: 1700000000000 });
    expect(servedCopiesSnapshot()).toEqual([{ key: "invoices_lines_since", savedAt: 1700000000000 }]);
  });

  it("العلامة بتتغيّر لو نفس اللحظة بقت ناقصة", () => {
    markServedFromDevice("invoices_lines_since", 1700000000000);
    markServedFromDevice("invoices_lines_since", 1700000000000, { partial: true });
    expect(servedCopyOf("invoices_lines_since")?.partial).toBe(true);
  });
});

describe("شاشات الفلوس بتقرا العلامة", () => {
  it("التقارير: نسخة البنود داخلة في التحذير، وبنفس التحذير في الورق والواتساب والإكسل", () => {
    const src = read("routes/_authenticated/reports.tsx");
    expect(src).toContain('useServedCopy("invoices_lines_since")');
    expect(src).toContain("linesNote");
    // التحذير بيركب على نفس `incompleteNote` اللي الورق والواتساب والإكسل بيقروا منها.
    expect(src).toMatch(/const incompleteNote = \[/);
    expect(src).toContain("figuresPartial");
  });

  it("الأرباح: نفس العلامة ونفس السطر", () => {
    const src = read("routes/_authenticated/profits.tsx");
    expect(src).toContain('useServedCopy("invoices_lines_since")');
    expect(src).toContain("linesCopy.partial");
  });
});

describe("التقرير ما بيتحسبش مرتين (عيب ٧٧)", () => {
  it("التقارير: الفترة متثبتة، والفاضي مرجع ثابت", () => {
    const src = read("routes/_authenticated/reports.tsx");
    expect(src).toContain("const win = useMemo(() => periodWindow(period), [period]);");
    expect(src).toContain("const refInvoices = useMemo(() => refInvoicesData ?? NO_INVOICES, [refInvoicesData]);");
    expect(src).toContain("const NO_INVOICES: Invoice[] = [];");
  });

  it("الأرباح وترتيب الربح: نفس القاعدة", () => {
    for (const p of ["routes/_authenticated/profits.tsx", "routes/_authenticated/profit-rank.tsx"]) {
      const src = read(p);
      expect(src).toContain("NO_INVOICES");
      expect(src).toContain("const refInvoices = useMemo(");
    }
  });
});
