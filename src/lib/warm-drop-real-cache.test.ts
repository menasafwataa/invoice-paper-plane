import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";
import { dropBeforeDownload } from "./warmup";
import { markServedFromDevice, resetServedCopies } from "./offline-cache";

/**
 * القايمة اللي الجهاز ردّ عليها فاضية بتتمسح قبل التنزيل — على كاش react-query **حقيقي** (٢٠ ديسمبر ٢٠٢٦).
 *
 * `87bdf36` زوّد شرط: ما نمسحش قايمة فيه شاشة معلّقة عليها أو قراءة شغالة، لأن المسح بيلغي القراءة
 * والقراءة الملغية بترجع `[]`. الشرط ده صح، بس اللي بعده بقى `dropBeforeDownload` بترجّع `false`
 * لو مفيش سجل للقايمة في الكاش — والتست القديم كان بيعمل mock بكاش فاضي، فبقى بيقيس حالة مش
 * موجودة في البرنامج وبقى أحمر من غير عيب حقيقي.
 *
 * الحارس ده بيقيس القرار على الكاش الحقيقي: سجل موجود وفاضي ومن غير شاشة = يتمسح (التنزيل بيسأل
 * السيرفر)، وسجل عليه شاشة = ما يتمسحش.
 */
describe("مسح القايمة الفاضية قبل التنزيل", () => {
  beforeEach(() => {
    localStorage.clear();
    resetServedCopies();
    markServedFromDevice("customers", Date.now());
  });

  it("سجل فاضي من غير شاشة ⇒ بيتمسح، والتنزيل بيسأل السيرفر", () => {
    const qc = new QueryClient();
    qc.setQueryData(["customers"], []);
    expect(dropBeforeDownload(qc, "customers")).toBe(true);
    qc.removeQueries({ queryKey: ["customers"] });
    expect(qc.getQueryData(["customers"])).toBeUndefined();
  });

  it("سجل فاضي وشاشة معلّقة عليه ⇒ ما بيتمسحش (المسح بيلغي قراءتها)", () => {
    const qc = new QueryClient();
    qc.setQueryData(["customers"], []);
    const observer = new QueryObserver(qc, { queryKey: ["customers"] });
    const unsub = observer.subscribe(() => {});
    expect(dropBeforeDownload(qc, "customers")).toBe(false);
    unsub();
  });

  it("مفيش سجل في الكاش ⇒ مفيش حاجة تتمسح", () => {
    const qc = new QueryClient();
    expect(dropBeforeDownload(qc, "customers")).toBe(false);
  });

  it("سجل من غير علامة إن الجهاز ردّ عليه ⇒ ما بيتمسحش", () => {
    resetServedCopies();
    const qc = new QueryClient();
    qc.setQueryData(["customers"], []);
    expect(dropBeforeDownload(qc, "customers")).toBe(false);
  });
});
