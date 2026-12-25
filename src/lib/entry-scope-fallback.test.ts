import { beforeEach, describe, expect, it } from "vitest";
import { readOfflineEntry, resetOfflineCacheForTests } from "./offline-cache";

/**
 * **الصف بيتقرا من السكوب اللي اتكتب فيه** (٢٥ ديسمبر ٢٠٢٦، بيانات الجهاز: فاتورة مسترجعة مكتوبة
 * تحت `ocache-v2:u:<user>:local-company-…|invoice:<id>` والقراءة بترجع فاضية ⇒ «الفاتورة مش موجودة
 * على الجهاز»).
 *
 * مفتاح الصف جواه الشركة، والشركة بتتغيّر بين الكتابة والقراءة. القراءة لازم تجرّب السكوبات المسجّلة.
 */
const USER = "u-scope-fallback";

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("ocache-v2:last", USER);
  resetOfflineCacheForTests();
});

describe("قراءة صف مكتوب في سكوب شركة تانية", () => {
  it("بتلاقيه بدل ما ترجّع فاضي", async () => {
    localStorage.setItem(
      `ocache-v2:u:${USER}:local-company-x`,
      JSON.stringify({ "invoice:abc": { data: { id: "abc", number: "00004" }, savedAt: Date.now() } }),
    );
    const row = await readOfflineEntry<{ id: string }>("invoice:abc", USER);
    expect(row?.id).toBe("abc");
  });
});
