import { beforeEach, describe, expect, it } from "vitest";

import { readOfflineEntry, writeOfflineEntry } from "./offline-cache";

/**
 * **الحماية في دالة الكتابة نفسها، مش في المسار** (٢٦ ديسمبر ٢٠٢٦).
 *
 * مسار واحد اتصلّح النهاردة، وباچر مسار جديد ممكن يكسر القاعدة من غير ما حد ياخد باله. فالقاعدة
 * مكانها المخزن: أي كتابة لمفتاح `invoice_items` بمصفوفة **أقل** من اللي على الجهاز بتترفض،
 * واللي على الجهاز بيفضل زي ما هو. الحذف الصريح (`removeOfflineEntry`) هو الباب الوحيد للنقص.
 */

const USER = "u-1";
const rows = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `r${from + i}` }));

const count = async (name = "invoice_items") => {
  const back = await readOfflineEntry<unknown[]>(name, USER);
  return Array.isArray(back) ? back.length : 0;
};

describe("كتابة البنود ما بتنقصش", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("٣٠٠٠ على الجهاز ثم كتابة ٤٩٧: مرفوضة، والعدد بيفضل ٣٠٠٠", async () => {
    await writeOfflineEntry(USER, "invoice_items", { data: rows(3000), savedAt: 1 } as never);
    await writeOfflineEntry(USER, "invoice_items", { data: rows(497, 90_000), savedAt: 2 } as never);
    expect(await count()).toBe(3000);
  });

  it("الزيادة بتعدي عادي", async () => {
    await writeOfflineEntry(USER, "invoice_items", { data: rows(3000), savedAt: 1 } as never);
    await writeOfflineEntry(USER, "invoice_items", { data: rows(3500, 90_000), savedAt: 2 } as never);
    expect(await count()).toBe(3500);
  });

  it("الكتابة اللي بنفس العدد بتعدي (تحديث صف مش نقص)", async () => {
    await writeOfflineEntry(USER, "invoice_items", { data: rows(3000), savedAt: 1 } as never);
    await writeOfflineEntry(USER, "invoice_items", { data: rows(3000), savedAt: 2 } as never);
    expect(await count()).toBe(3000);
  });

  it("الجداول التانية ما اتقفلتش: الفواتير بتنقص لما المستخدم يمسح", async () => {
    await writeOfflineEntry(USER, "invoices", { data: rows(10), savedAt: 1 } as never);
    await writeOfflineEntry(USER, "invoices", { data: rows(3), savedAt: 2 } as never);
    expect(await count("invoices")).toBe(3);
  });
});
