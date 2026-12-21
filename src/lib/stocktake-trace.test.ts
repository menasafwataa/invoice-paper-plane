import { beforeEach, describe, expect, it } from "vitest";
import { clearStocktakeTrace, readStocktakeTrace, stocktakeTraceText, traceStocktake } from "./stocktake-trace";

beforeEach(() => localStorage.clear());

describe("تتبع الجرد: بيتكتب على الجهاز ويتقرا", () => {
  it("الخطوات الخمس بتتسجل بالترتيب", () => {
    traceStocktake("input", "كبدة صافي سورية · مكتوب 0 · أساسي 0 · النظام -27");
    traceStocktake("counts", "مدخلات 1 · تغييرات 1");
    traceStocktake("approve", "1 صنف");
    traceStocktake("write", "مطلوب 0");
    traceStocktake("after", "اتكتب 1");
    const rows = readStocktakeTrace();
    expect(rows.map((r) => r.step)).toEqual(["input", "counts", "approve", "write", "after"]);
    expect(stocktakeTraceText()).toContain("st:after");
  });

  it("بيمسح", () => {
    traceStocktake("input", "x");
    clearStocktakeTrace();
    expect(readStocktakeTrace()).toEqual([]);
  });

  it("محدود: مش بيكبر من غير سقف", () => {
    for (let i = 0; i < 320; i += 1) traceStocktake("write", `صف ${i}`);
    expect(readStocktakeTrace()).toHaveLength(300);
    expect(readStocktakeTrace().at(-1)!.text).toBe("صف 319");
  });
});
