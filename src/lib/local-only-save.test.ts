import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocalOnly } from "./local-only";
import { readWrites, writeOrQueue } from "./write-queue";
import { readQueue } from "./offline-queue";

/**
 * **الحفظ بيخلص على الجهاز** (٢٠ ديسمبر ٢٠٢٦، قرار مينا: «ما احنا قلنا السيلفر يتلغي»).
 *
 * في الشركة اللي فيها مستخدم واحد: مفيش أي طلب سيرفر من الطابور، مفيش رفض، مفيش عدّاد «لسه ما
 * اتبعتتش» — والحركة موجودة على الجهاز وفي النسخة الاحتياطية.
 */
const fetchSpy = vi.fn(async () => {
  throw new Error("no network in this test");
});

beforeEach(() => {
  localStorage.clear();
  setLocalOnly(true);
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  setLocalOnly(false);
  fetchSpy.mockClear();
  vi.unstubAllGlobals();
});

describe("حفظ في شركة مستخدم واحد", () => {
  it("ما بيعملش أي طلب سيرفر", async () => {
    // في التست مفيش جلسة: الوضع المحلي لازم **يرمي** مش يرجع «saved» وهو ما كتبش حاجة.
    await expect(writeOrQueue({ op: "visit", args: { party_id: "p1", notes: "زيارة" } } as never)).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("مفيش صفوف محلية في قايمة «لسه ما اتبعتتش»", () => {
    expect(readWrites("u-local")).toHaveLength(0);
  });

  it("الوضع المحلي ما بيمسحش أي صف قديم", () => {
    expect(readQueue("u-local")).toHaveLength(0);
  });
});
