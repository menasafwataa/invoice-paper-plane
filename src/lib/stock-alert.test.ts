import { describe, expect, it } from "vitest";
import { stockAlert } from "./types";
import { stockAlertCounts, stockAlertLabel, stockAlertSentence, stockAlertTotal } from "./stock-alert";

const item = (qty: number, min_qty: number, cost_price = 10) => ({ qty, min_qty, cost_price });
const t = (key: string, vars?: Record<string, string | number>) =>
  key.replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));

describe("حالة الصنف على الرف: «خلص» غير «وصل حد الطلب»", () => {
  it("رصيد صفر يعني خلص من المخزون، حتى لو حد الطلب صفر", () => {
    expect(stockAlert(item(0, 0))).toBe("out");
    expect(stockAlert(item(0, 5))).toBe("out");
    expect(stockAlertLabel("out")).toBe("خلص من المخزون");
  });

  it("رصيد أقل من أو يساوي حد الطلب يعني وصل حد الطلب", () => {
    expect(stockAlert(item(3, 5))).toBe("low");
    expect(stockAlert(item(5, 5))).toBe("low");
    expect(stockAlertLabel("low")).toBe("وصل حد الطلب");
  });

  it("رصيد فوق الحد مفيش عليه تنبيه", () => {
    expect(stockAlert(item(6, 5))).toBeNull();
  });

  it("صنف ما اتشراش ولا ليه رصيد مش تنبيه", () => {
    expect(stockAlert({ qty: 0, min_qty: 0, cost_price: 0 })).toBeNull();
  });

  it("الجملة بتعدّ الحالتين وتسمّي كل واحدة باسمها", () => {
    const counts = stockAlertCounts([item(0, 0), item(0, 3), item(2, 5), item(9, 1)]);
    expect(counts).toEqual({ out: 2, low: 1, negative: 0, unrecorded: 0, attention: 3, total: 4 });
    expect(stockAlertTotal(counts)).toBe(3);
    expect(stockAlertSentence(counts, t)).toBe("2 صنف خلص من المخزون · 1 صنف وصل حد الطلب");
    expect(stockAlertSentence({ out: 0, low: 1, negative: 0, unrecorded: 0, attention: 1, total: 1 }, t)).toBe("1 صنف وصل حد الطلب");
    expect(stockAlertSentence({ out: 1, low: 0, negative: 0, unrecorded: 0, attention: 1, total: 1 }, t)).toBe("1 صنف خلص من المخزون");
  });

  it("السالب أقل من صفر، و«خلص» صفر بالظبط", () => {
    expect(stockAlert(item(-38, 0))).toBe("negative");
    expect(stockAlert(item(0, 0))).toBe("out");
    expect(stockAlertLabel("negative")).toBe("مخزونه سالب");
    const counts = stockAlertCounts([item(-38, 0), item(0, 0)]);
    expect([counts.negative, counts.out]).toEqual([1, 1]);
    expect(stockAlertTotal(counts)).toBe(2);
  });
});
