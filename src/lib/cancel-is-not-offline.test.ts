import { beforeEach, describe, expect, it } from "vitest";
import { isCancellation, isNetworkFailure, NeedsConnectionError, OfflineNowError } from "./offline-errors";
import { resetLinkDownForTests, withOfflineFallback } from "./offline-cache";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * **الإلغاء مش انقطاع** (١٩ ديسمبر ٢٠٢٦).
 *
 * على صفحة الأصناف، اعتراض على `fetch` سجّل `products/suppliers/customers` بترجع
 * `AbortError: signal is aborted without reason`، وإعادة المحاولة بنفس الطلب رجّعت ٢٠٠. السبب:
 * `isNetworkFailure` كانت بتعتبر أي خطأ من غير `code` ورسالته فيها «abort» شبكة ساقطة ⇒
 * `linkDown` تقفل الرابط ٢٠ ثانية وتلغي القراءات التانية ⇒ كل واحدة تلغي اللي بعدها ⇒ القايمة
 * ترجع `[]` والشاشة تقول «لا توجد أصناف» والصنف موجود على السيرفر.
 */
describe("تصنيف الإلغاء", () => {
  it("AbortError من إلغاء عادي = إلغاء، مش شبكة ساقطة", () => {
    const abort = new DOMException("signal is aborted without reason", "AbortError");
    expect(isCancellation(abort)).toBe(true);
    expect(isNetworkFailure(abort)).toBe(false);
  });

  it("نفس الحالة لما تيجي كـError عادي باسم AbortError (زي fetch في بعض المتصفحات)", () => {
    const abort = new Error("The user aborted a request.");
    abort.name = "AbortError";
    expect(isNetworkFailure(abort)).toBe(false);
  });

  it("CancelledError = إلغاء", () => {
    const cancelled = new Error("cancelled");
    cancelled.name = "CancelledError";
    expect(isCancellation(cancelled)).toBe(true);
    expect(isNetworkFailure(cancelled)).toBe(false);
  });

  it("انقطاع حقيقي لسه بيتصنّف انقطاع", () => {
    expect(isNetworkFailure(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNetworkFailure(new Error("network timeout"))).toBe(true);
    expect(isNetworkFailure(new NeedsConnectionError())).toBe(true);
  });

  it("أوفلاين فعلًا: OfflineNowError انقطاع مش إلغاء", () => {
    expect(isCancellation(new OfflineNowError())).toBe(false);
  });

  it("«Network connection aborted» انقطاع حقيقي، مش إلغاء", () => {
    const dropped = new TypeError("Network connection aborted");
    expect(isCancellation(dropped)).toBe(false);
    expect(isNetworkFailure(dropped)).toBe(true);
    const lost = new Error("connection lost");
    lost.name = "AbortError";
    expect(isCancellation(lost)).toBe(false);
  });

  it("«connection lost» و«connection reset» انقطاع، حتى لو جه كـAbortError/كود ٢٠", () => {
    for (const message of ["connection lost", "connection reset by peer", "Network connection aborted"]) {
      expect(isNetworkFailure(new TypeError(message))).toBe(true);
      const asAbort = new Error(message);
      asAbort.name = "AbortError";
      expect(isCancellation(asAbort)).toBe(false);
      expect(isNetworkFailure(asAbort)).toBe(true);
    }
  });

  it("مفيش حالة تالتة: كل خطأ إما إلغاء أو انقطاع أو رفض سيرفر", () => {
    const cases: Array<[unknown, "cancel" | "network" | "server"]> = [
      [new DOMException("signal is aborted without reason", "AbortError"), "cancel"],
      [new TypeError("Failed to fetch"), "network"],
      [Object.assign(new Error("duplicate key"), { code: "23505" }), "server"],
    ];
    for (const [error, expected] of cases) {
      const actual = isCancellation(error) ? "cancel" : isNetworkFailure(error) ? "network" : "server";
      expect(actual).toBe(expected);
    }
  });

  it("رفض السيرفر (بكود) مش انقطاع", () => {
    const refusal = Object.assign(new Error("duplicate key value"), { code: "23505" });
    expect(isNetworkFailure(refusal)).toBe(false);
  });
});

/**
 * الرابط بيسقط لقرار قراءة واحدة: التانية بتوقف **الانتظار** وترد من نسخة الجهاز، بس طلبها ما
 * بيتلغاش. قبل الإصلاح كانت بتتلغي، وكل قراءة ملغية كانت تعيد إعلان الرابط ساقط.
 */
describe("قراءة بتفوت المهلة ما بتلغيš القراءات التانية", () => {
  beforeEach(() => resetLinkDownForTests());

  it("طلب القراءة التانية ما اتلغاش لما الأولى قالت إن الرابط ساقط", async () => {
    let secondAborted = false;
    const second = withOfflineFallback(
      "products",
      async (signal) => {
        signal.addEventListener("abort", () => {
          secondAborted = true;
        });
        await sleep(60);
        return [{ id: "p1" }];
      },
      [] as { id: string }[],
      5000,
    );
    // الأولى مهلة ١٠ مللي: بتفوت وبتعلن إن الرابط ساقط.
    const first = await withOfflineFallback(
      "customers",
      async () => {
        await sleep(200);
        return [] as { id: string }[];
      },
      [] as { id: string }[],
      10,
    );
    expect(first).toEqual([]);
    await second;
    expect(secondAborted).toBe(false);
  });
});
