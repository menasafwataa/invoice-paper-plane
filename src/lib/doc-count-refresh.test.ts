import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { refreshAfterMoneyChange } from "./invoice-cache";

/**
 * **عدّاد المستندات بيتحدّث بعد الحذف** (٢٥ ديسمبر ٢٠٢٦، vc281).
 *
 * المراجع شاف «١٢ فاتورة و٤ سند» في تذييل شاشة العملاء بعد ما حذف سند (بقي ٣)، وفضل كده بعد
 * ريفريش. العدّاد بيقرا `doc_counts` و`saved-row-counts`، والاتنين مكانوش في قايمة الإبطال بعد
 * حفظ/حذف. التست بيمسك الجذر: الإبطال لازم يشملهم.
 */
describe("تحديث عدّاد المستندات بعد أي تغيير فلوس", () => {
  it("بيبطّل doc_counts و saved-row-counts", () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, "invalidateQueries").mockResolvedValue(undefined);
    vi.spyOn(qc, "refetchQueries").mockResolvedValue(undefined);
    refreshAfterMoneyChange(qc);
    const keys = spy.mock.calls.map((c) => String((c[0] as { queryKey?: unknown[] })?.queryKey?.[0] ?? ""));
    expect(keys).toContain("doc_counts");
    expect(keys).toContain("saved-row-counts");
  });
});
