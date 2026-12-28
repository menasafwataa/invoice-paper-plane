import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { editSaveGate, rebuildLinesSummary, rebuildStockEffect } from "./invoice-edit-save";

/**
 * **فاتورة محفوظة من غير بنود** (٢٨ ديسمبر ٢٠٢٦، البوابة: ٣٧٥ فاتورة في ملف مينا زي L-CR-16729).
 * الحفظ عليها كان مقفول للأبد، فمفيش طريقة يصلّحها من البرنامج.
 *
 * القاعدة اللي التست بيحرسها: القفل بيفتح **بس** بتأكيد صريح من المستخدم بعد ما يشوف الأرقام، ومفيش
 * رقم على الفاتورة بيتغيّر قبل كده، والمخزون ما بيتحركش مرتين لو الحركة مسجّلة.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

describe("قفل الحفظ على فاتورة بلا بنود", () => {
  const base = { editRequested: true, loaded: true, missingParty: false, missingItems: true };

  it("من غير تأكيد: مقفول، والسبب «items»", () => {
    expect(editSaveGate(base)).toEqual({ blocked: true, why: "items" });
  });

  it("بتأكيد المستخدم: بيفتح", () => {
    expect(editSaveGate({ ...base, linesRebuilt: true })).toEqual({ blocked: false, why: null });
  });

  it("التأكيد ما بيفتحش قفل العميل ولا التحميل", () => {
    expect(editSaveGate({ ...base, missingParty: true, linesRebuilt: true }).why).toBe("party");
    expect(editSaveGate({ ...base, loaded: false, linesRebuilt: true }).why).toBe("loading");
  });

  it("فاتورة مش ناقصة ما بتتأثرش بالعلم", () => {
    expect(editSaveGate({ editRequested: false, loaded: false, missingParty: false, missingItems: false, linesRebuilt: true })).toEqual({ blocked: false, why: null });
  });
});

describe("أرقام شاشة إعادة الإدخال", () => {
  it("الإجمالي الحالي والمدفوع والمقترح والفرق والباقي", () => {
    const s = rebuildLinesSummary({ currentTotal: 1015, currentPaid: 400, proposedTotal: 1200 });
    expect(s).toEqual({ currentTotal: 1015, currentPaid: 400, proposedTotal: 1200, difference: 185, remaining: 800 });
  });

  it("بتقرّب لخانتين ومش بتعدّل الأرقام الداخلة", () => {
    const s = rebuildLinesSummary({ currentTotal: 100.005, currentPaid: 0.004, proposedTotal: 100.004 });
    expect(s.currentTotal).toBe(100.01);
    expect(s.currentPaid).toBe(0);
    expect(s.proposedTotal).toBe(100);
    expect(s.difference).toBe(-0.01);
  });
});

describe("المخزون عند إعادة الإدخال", () => {
  it("حركة مسجّلة قبل كده ⇒ ما يتحركش تاني", () => {
    expect(rebuildStockEffect({ stockApplied: true, units: 12 })).toEqual({ movesStock: false, units: 12, why: "applied-before" });
  });

  it("مفيش حركة مسجّلة ⇒ يتحرك مرة واحدة بالوحدات", () => {
    expect(rebuildStockEffect({ stockApplied: false, units: 12 })).toEqual({ movesStock: true, units: 12, why: "will-move" });
  });

  it("مفيش كميات ⇒ مفيش حركة", () => {
    expect(rebuildStockEffect({ stockApplied: false, units: 0 })).toEqual({ movesStock: false, units: 0, why: "no-units" });
  });
});

describe("الشاشة بتحترم القاعدة دي", () => {
  it("الحفظ مفتوح بس بعد تأكيد ووجود بنود", () => {
    expect(SRC).toContain("const linesRebuilt = linesUnknown && rebuildConfirmed && items.length > 0;");
    expect(SRC).toContain("linesRebuilt,");
  });

  it("التأكيد بيحصل بزرار صريح بعد عرض الأرقام", () => {
    expect(SRC).toContain('t("أدخل بنود الفاتورة دي")');
    expect(SRC).toContain('t("الإجمالي الحالي:")');
    expect(SRC).toContain('t("المدفوع الحالي:")');
    expect(SRC).toContain('t("الإجمالي من بنودك:")');
    expect(SRC).toContain("setRebuildConfirmed(true)");
  });

  it("المخزون ما بيتحركش مرتين لو الحركة مسجّلة", () => {
    expect(SRC).toContain("if (linesRebuilt && !rebuildStock.movesStock) {");
  });
});
