import { describe, expect, it } from "vitest";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { dropBeforeDownload } from "./warmup";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * **التنزيل ما يلغيš قراءة الشاشة** (١٩ ديسمبر ٢٠٢٦).
 *
 * `runStep` كان بيمسح المفتاح من الكاش قبل ما ينزّله (`removeQueries`)، والمسح بيلغي أي قراءة شغالة
 * على نفس المفتاح من جوه react-query. على جهاز جديد التنزيل بيبدأ مع أول فتح، فالشاشة بتقرا نفس
 * القايمة في نفس اللحظة ⇒ قراءتها تتلغى بـ`AbortError` ⇒ ترجع `[]` ⇒ «لا توجد أصناف» والصنف موجود.
 *
 * الحارس: المسح بيحصل بس لما مافيش حد بيقرا المفتاح ولا قراءة في الهوا.
 */
describe("مسح القايمة قبل التنزيل", () => {
  it("قراءة شغالة على نفس المفتاح ما بتتلغاش", async () => {
    const qc = new QueryClient();
    let finished = false;
    const promise = qc.fetchQuery({
      queryKey: ["products"],
      queryFn: async () => {
        await sleep(40);
        finished = true;
        return [{ id: "p1" }];
      },
    });
    await sleep(5);
    // القراءة في الهوا ⇒ ممنوع المسح
    expect(qc.getQueryCache().find({ queryKey: ["products"] })?.state.fetchStatus).toBe("fetching");
    expect(dropBeforeDownload(qc, "products")).toBe(false);
    const rows = await promise;
    // وصلت لآخرها: ما اتلغتش
    expect(finished).toBe(true);
    expect(rows).toEqual([{ id: "p1" }]);
  });

  it("شاشة معلّقة على القايمة ⇒ ممنوع المسح", async () => {
    const qc = new QueryClient();
    const observer = new QueryObserver(qc, {
      queryKey: ["products"],
      queryFn: async () => [{ id: "p1" }],
    });
    const stop = observer.subscribe(() => {});
    await sleep(5);
    expect(qc.getQueryCache().find({ queryKey: ["products"] })!.getObserversCount()).toBeGreaterThan(0);
    expect(dropBeforeDownload(qc, "products")).toBe(false);
    stop();
  });

  it("مفيش قايمة في الكاش ⇒ مفيش مسح", () => {
    const qc = new QueryClient();
    expect(dropBeforeDownload(qc, "products")).toBe(false);
  });
});
