// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { STOCKTAKE_TRACE_KEY, STOCKTAKE_TRACE_MAX, flushStocktakeTrace, readStocktakeTrace, traceStocktake, traceStocktakeSoon } from "./stocktake-trace";

/**
 * التجميد في شاشة الجرد (٢١ ديسمبر ٢٠٢٦): الكتابة المتزامنة في التخزين مع كل خانة.
 * المقياس هنا: كام مرة بنكتب في التخزين لما بنعدّي ٢٠ خانة.
 */
const rows = Array.from({ length: STOCKTAKE_TRACE_MAX }, (_, i) => ({ at: 1, step: "write" as const, text: `صنف ${i} · مطلوب 0 · النظام 5` }));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(STOCKTAKE_TRACE_KEY, JSON.stringify(rows));
});

describe("تكلفة الكتابة أثناء الكتابة في الجرد", () => {
  it("الكتابة المؤجّلة: ٢٠ خانة = صفر كتابة متزامنة، وكتابة واحدة عند الهدوء", () => {
    let writes = 0;
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === STOCKTAKE_TRACE_KEY) writes += 1;
      return real.call(this, k, v);
    };
    try {
      for (let i = 0; i < 20; i += 1) traceStocktakeSoon("input", `صنف ${i} · مكتوب 0`);
      expect(writes).toBe(0);
      flushStocktakeTrace();
      expect(writes).toBe(1);
    } finally {
      Storage.prototype.setItem = real;
    }
    const saved = readStocktakeTrace();
    expect(saved.length).toBe(STOCKTAKE_TRACE_MAX);
    expect(saved[saved.length - 1]!.text).toContain("مكتوب 0");
  });

  it("الطريقة القديمة: كتابة مع كل خانة", () => {
    let writes = 0;
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === STOCKTAKE_TRACE_KEY) writes += 1;
      return real.call(this, k, v);
    };
    try {
      for (let i = 0; i < 20; i += 1) traceStocktake("input", `صنف ${i} · مكتوب 0`);
    } finally {
      Storage.prototype.setItem = real;
    }
    expect(writes).toBe(20);
  });
});
