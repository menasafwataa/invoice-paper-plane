// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { appendStockLog, countLogRow, readStockLog, STOCK_LOG_MAX, stockLogDeltas, trimStockLog } from "./stock-log";

/**
 * **حركة الجرد لازم تفضل بعد إعادة فتح البرنامج** (٢١ ديسمبر ٢٠٢٦): السجل على القرص مش في الذاكرة.
 * والحارس التاني: تقليم السجل ما يغيّرش مجموع الحركات (سطر افتتاحي بيعوّض اللي اتشال).
 */
const USER = "user-stock-log";

beforeEach(() => {
  localStorage.clear();
});

describe("سجل الحركات على القرص", () => {
  it("حركة بتتكتب، وبعد «إعادة الفتح» بتتقرا تاني بنفس الرقمين", async () => {
    await appendStockLog(USER, [countLogRow({ id: "m1", productId: "p1", before: -12, after: 0, at: "2026-12-21T12:00:00.000Z" })]);
    const read = await readStockLog(USER);
    expect(read).toBeTruthy();
    expect(read!.map((r) => [r.product_id, r.qty_before, r.qty_after])).toEqual([["p1", -12, 0]]);
  });

  it("٥٠٠ صنف بجردتين متتاليتين: مجموع الحركات = الفرق الكلي لكل صنف", async () => {
    const ids = Array.from({ length: 500 }, (_, i) => `p${i}`);
    const products = new Map(ids.map((id, i) => [id, -5 + (i % 7)]));
    const first = new Map(ids.map((id) => [id, 0]));
    const second = new Map(ids.map((id) => [id, 3]));

    const rows1 = ids.map((id) =>
      countLogRow({ id: `a-${id}`, productId: id, before: products.get(id)!, after: first.get(id)!, at: "2026-12-21T12:00:00.000Z", clientId: `c-a-${id}` }),
    );
    await appendStockLog(USER, rows1);
    // بعد الجردة الأولى: products.qty = ٠ لكل صنف، ومجموع الحركات لازم يساوي الفرق من البداية.
    let log = (await readStockLog(USER))!;
    let deltas = stockLogDeltas(log);
    for (const id of ids) {
      const expected = 0 - products.get(id)!;
      expect(deltas.get(id)).toBe(expected);
      expect(products.get(id)! + deltas.get(id)!).toBe(0);
    }

    const rows2 = ids.map((id) =>
      countLogRow({ id: `b-${id}`, productId: id, before: 0, after: second.get(id)!, at: "2026-12-21T13:00:00.000Z", clientId: `c-b-${id}` }),
    );
    await appendStockLog(USER, rows2);
    log = (await readStockLog(USER))!;
    deltas = stockLogDeltas(log);
    for (const id of ids) {
      expect(products.get(id)! + deltas.get(id)!).toBe(3);
    }
    expect(log.length).toBe(1000);
  });

  it("نفس الكتابة مرتين ما بتضاعفش الحركة على القرص", async () => {
    const row = countLogRow({ id: "m1", productId: "p1", before: -12, after: 0, at: "2026-12-21T12:00:00.000Z", clientId: "c-1" });
    await appendStockLog(USER, [row]);
    await appendStockLog(USER, [row]);
    const log = (await readStockLog(USER))!;
    expect(log).toHaveLength(1);
    expect(stockLogDeltas(log).get("p1")).toBe(12);
  });

  it("التقليم بيحافظ على مجموع الحركات بسطر افتتاحي مسجّل", () => {
    const rows = Array.from({ length: 10 }, (_, i) =>
      countLogRow({ id: `m${i}`, productId: "p1", before: i, after: i + 1, at: `2026-12-21T12:0${i}:00.000Z` }),
    );
    const trimmed = trimStockLog(rows, 4);
    expect(trimmed.length).toBeLessThanOrEqual(4);
    const before = stockLogDeltas(rows).get("p1");
    const after = stockLogDeltas(trimmed).get("p1");
    expect(after).toBe(before);
    expect(trimmed.some((r) => r.kind === "opening")).toBe(true);
  });

  it("سقف السجل رقم حقيقي ومش صفر", () => {
    expect(STOCK_LOG_MAX).toBeGreaterThanOrEqual(1000);
  });
});
