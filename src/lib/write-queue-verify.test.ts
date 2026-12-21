// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readWrites, writeQueuedRows, type QueuedWrite } from "./write-queue";

const row = (id: string): QueuedWrite =>
  ({ op: "payment", qid: `L-${id}`, clientId: id, createdAt: Date.now(), attempts: 0, local: true, args: { party_type: "customer", party_id: "p1", party_name: "عميل", amount: 50 } }) as unknown as QueuedWrite;

describe("حفظ الصفوف: بيتأكد إن الكتابة حصلت قبل ما يقول تم", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("كتابة عادية: بترجع true والصفوف بتتقرا", () => {
    expect(writeQueuedRows("u1", [row("a")])).toBe(true);
    expect(readWrites("u1").map((w) => w.clientId)).toEqual(["a"]);
  });

  it("تخزين بيرمي: بترجع false (مش تم)", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(writeQueuedRows("u1", [row("a")])).toBe(false);
    spy.mockRestore();
  });

  it("تخزين بيبلع الكتابة في صمت: بترجع false بعد القراءة للمقارنة", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => undefined);
    expect(writeQueuedRows("u1", [row("a")])).toBe(false);
    spy.mockRestore();
  });
});
