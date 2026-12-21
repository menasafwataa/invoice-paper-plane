import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ITEM_WRITE_DELAY_MS, createItemWriteQueue } from "./item-write-queue";

/**
 * حارس الكتابة المؤجلة في بنود الفاتورة: الكتابة مش بتوصل مع كل حرف، وبتوصل كاملة عند الخروج من
 * الخانة أو قبل الحفظ. من غيره، أي إصلاح بيرجع للسلوك القديم (تجميد) ما هيتلقطش.
 */
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("طابور كتابة بنود الفاتورة", () => {
  it("الرقم ما بيوصلش فورًا، وبيوصل مرة واحدة بعد التوقف", () => {
    const applied: Array<[string, number]> = [];
    const q = createItemWriteQueue((k, v) => applied.push([k, v]));
    q.schedule("price:1", 31);
    q.schedule("price:1", 31.2);
    q.schedule("price:1", 31.25);
    expect(applied).toEqual([]);
    vi.advanceTimersByTime(ITEM_WRITE_DELAY_MS - 1);
    expect(applied).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(applied).toEqual([["price:1", 31.25]]);
  });

  it("الخروج من الخانة بيطبّق فورًا بالرقم الأخير", () => {
    const applied: Array<[string, number]> = [];
    const q = createItemWriteQueue((k, v) => applied.push([k, v]));
    q.schedule("qty:2", 24);
    q.flush("qty:2");
    expect(applied).toEqual([["qty:2", 24]]);
    vi.advanceTimersByTime(ITEM_WRITE_DELAY_MS * 2);
    expect(applied).toEqual([["qty:2", 24]]);
  });

  it("الحفظ بيطبّق كل اللي معلّق مرة واحدة", () => {
    const applied: Array<[string, number]> = [];
    const q = createItemWriteQueue((k, v) => applied.push([k, v]));
    q.schedule("qty:0", 2);
    q.schedule("price:0", 43);
    q.schedule("price:3", 31.25);
    q.flushAll();
    expect(applied.sort()).toEqual([
      ["price:0", 43],
      ["price:3", 31.25],
      ["qty:0", 2],
    ]);
    vi.advanceTimersByTime(ITEM_WRITE_DELAY_MS * 2);
    expect(applied).toHaveLength(3);
  });

  it("مفيش تطبيق مرتين بعد الحفظ", () => {
    const applied: Array<[string, number]> = [];
    const q = createItemWriteQueue((k, v) => applied.push([k, v]));
    q.schedule("price:1", 10);
    q.flushAll();
    q.flush("price:1");
    vi.advanceTimersByTime(ITEM_WRITE_DELAY_MS * 2);
    expect(applied).toEqual([["price:1", 10]]);
  });
});
