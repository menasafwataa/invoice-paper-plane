import { describe, expect, it } from "vitest";
import { isInterruptedDelete, runDeleteWithRetry } from "./delete-retry";

/**
 * **«حذف بياناتي» ما يتقطعش** (٣٠ ديسمبر ٢٠٢٦، عيبان ٤٨ و٥٢): نداء RPC واحد على بيانات بحجم بيانات
 * مينا كان بيقطع في النص ويقول «تعذر». الحذف نفسه متكرر بأمان، فالعلاج: إعادة النداء عند القطع بس —
 * والرفض الحقيقي ما بيتعادش.
 */
const noWait = async () => undefined;

describe("إعادة نداء الحذف", () => {
  it("مهلة في السيرفر: بيعيد وبيخلص", async () => {
    let calls = 0;
    await runDeleteWithRetry(
      async () => {
        calls += 1;
        if (calls < 3) return { error: { code: "57014", message: "canceling statement due to statement timeout" } };
        return { error: null };
      },
      { wait: noWait },
    );
    expect(calls).toBe(3);
  });

  it("انقطاع الشبكة: بيعيد", async () => {
    let calls = 0;
    await runDeleteWithRetry(
      async () => {
        calls += 1;
        if (calls === 1) throw Object.assign(new Error("network request failed"), { name: "TypeError" });
        return { error: null };
      },
      { wait: noWait },
    );
    expect(calls).toBe(2);
  });

  it("رفض حقيقي (صلاحية): ما بيعيدش خالص", async () => {
    let calls = 0;
    await expect(
      runDeleteWithRetry(
        async () => {
          calls += 1;
          return { error: { code: "42501", message: "permission denied for function delete_my_data" } };
        },
        { wait: noWait },
      ),
    ).rejects.toMatchObject({ code: "42501" });
    expect(calls).toBe(1);
  });

  it("قطع مستمر: بيوقف بعد آخر محاولة وبيقول آخر سبب", async () => {
    let calls = 0;
    await expect(
      runDeleteWithRetry(
        async () => {
          calls += 1;
          return { error: { code: "57014", message: "statement timeout" } };
        },
        { wait: noWait },
      ),
    ).rejects.toMatchObject({ code: "57014" });
    expect(calls).toBe(4);
  });

  it("أول نداء ناجح: مرة واحدة بس", async () => {
    let calls = 0;
    await runDeleteWithRetry(
      async () => {
        calls += 1;
        return { error: null };
      },
      { wait: noWait },
    );
    expect(calls).toBe(1);
  });

  it("بيقرا القطع من الكود أو الرسالة", () => {
    expect(isInterruptedDelete({ code: "57014" })).toBe(true);
    expect(isInterruptedDelete({ message: "canceling statement due to statement timeout" })).toBe(true);
    expect(isInterruptedDelete({ name: "TimeoutError", message: "x" })).toBe(true);
    expect(isInterruptedDelete({ code: "42501", message: "permission denied" })).toBe(false);
    expect(isInterruptedDelete({ code: "PGRST116", message: "no rows" })).toBe(false);
  });
});
