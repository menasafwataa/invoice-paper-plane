import { beforeEach, describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { flushOfflineCache, isNotLoaded, offlineStorageKey, withOfflineFallback } from "./offline-cache";

const USER = "u-fresh";

/**
 * **«فاضي من إلغاء» ≠ «فاضي من جدول فاضي»** (١٩ ديسمبر ٢٠٢٦).
 *
 * على جهاز جديد مفيش نسخة قديمة، فحارس «الرد الفاضي ما يمسحش قايمة موجودة» مش بيمنع حاجة: أول نسخة
 * تتكتب هي الفاضية، والجهاز يفضل يقول «لا توجد أصناف» بعد كده لحد logout/login — يعني الإصلاح
 * نفسه ما يبانش. اللي بيمنع ده إن القراءة اللي رجّعت الفاضي كبديل (fallback) بتتعلّم `notLoaded`،
 * والحفظ بيتخطاها.
 */
describe("جهاز جديد: الفاضي البديل ما بيتخزّنش كنسخة", () => {
  beforeEach(() => localStorage.clear());

  it("قراءة فشلت ما بتكتبش [] في نسخة الجهاز", async () => {
    const qc = new QueryClient();
    const rows = await withOfflineFallback(
      "products",
      async () => {
        throw new TypeError("Failed to fetch");
      },
      [] as { id: string }[],
    );
    expect(rows).toEqual([]);
    // البديل الفاضي معروف: مش إجابة السيرفر
    expect(isNotLoaded("products")).toBe(true);
    qc.setQueryData(["products"], rows);
    await flushOfflineCache(qc, USER);
    const raw = localStorage.getItem(offlineStorageKey(USER)) ?? "";
    expect(raw).not.toContain('"products"');
  });

  // ملاحظة: في بيئة التيست القراءة بتاخد مسار الأوفلاين (`isOfflineNow`)، فالاختبار التاني عن
  // «إجابة سيرفر فاضية حقيقية بتتخزّن» مش ممكن يتكتب هنا بشكل صادق — وتغطيته موجودة في
  // `offline.test.ts` («an empty answer never widens a copy that already holds invoices»).
});
