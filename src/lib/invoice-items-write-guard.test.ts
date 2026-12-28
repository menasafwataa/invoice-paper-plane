import { beforeEach, describe, expect, it } from "vitest";

import { readOfflineEntry, writeOfflineEntry } from "./offline-cache";

/**
 * **الحماية في دالة الكتابة نفسها، مش في المسار** (٢٦ ديسمبر ٢٠٢٦).
 *
 * مسار واحد اتصلّح النهاردة، وباچر مسار جديد ممكن يكسر القاعدة من غير ما حد ياخد باله. فالقاعدة
 * مكانها المخزن: **مفيش صف بيتشال من كتابة**.
 *
 * **اتغيّر ٢٨ ديسمبر ٢٠٢٦** (الوالد: «المخزن ما ينقصش على القراءة، والرصيد بعد فتح كشف الحساب =
 * الرصيد قبله»): الحارس كان **بيرفض** الكتابة الأقصر، والرفض بيحمي المخزَّن بس بيضيّع الصف الجديد
 * (٥٠٠ صف أول رسم بتمسح ١٠٬٨٣١). بقى كل كتابة أقصر بلا إذن **بتتضمّ بالمعرّف**: الجاي يكسب
 * لمعرّفه، والباقي من المخزّن بترتيبه، والجديد في الأول. الحذف الحقيقي بيمشي بـ`allowShrink` صريح
 * (`removeOfflineEntry` / مسار الحذف) ومسجّل `allowed-shrink`.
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

  it("٣٠٠٠ على الجهاز ثم كتابة ٤٩٧: الـ٣٠٠٠ بيفضلوا، والـ٤٩٧ الجداد بيتضافوا", async () => {
    await writeOfflineEntry(USER, "invoice_items", { data: rows(3000), savedAt: 1 } as never);
    await writeOfflineEntry(USER, "invoice_items", { data: rows(497, 90_000), savedAt: 2 } as never);
    // مفيش صف من الـ٣٠٠٠ بيتشال، ومفيش صف جديد بيضيع: ٣٠٠٠ + ٤٩٧ معرّفات جديدة.
    expect(await count()).toBe(3497);
    const back = (await readOfflineEntry<Array<{ id: string }>>("invoice_items", USER)) ?? [];
    const ids = new Set(back.map((r) => r.id));
    for (let i = 0; i < 3000; i += 1) expect(ids.has(`r${i}`)).toBe(true);
    for (let i = 90_000; i < 90_497; i += 1) expect(ids.has(`r${i}`)).toBe(true);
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

  it("الفواتير كمان ما بتنقصش من كتابة: الحذف بيمشي بـallowShrink", async () => {
    await writeOfflineEntry(USER, "invoices", { data: rows(10), savedAt: 1 } as never);
    // كتابة أقصر بلا إذن: ضمّ — الـ١٠ بيفضلوا (مفيش صف بيتشال بالكتابة).
    await writeOfflineEntry(USER, "invoices", { data: rows(3), savedAt: 2 } as never);
    expect(await count("invoices")).toBe(10);
    // والحذف الحقيقي بيعدّي بالباب المخصص ليه.
    await writeOfflineEntry(USER, "invoices", { data: rows(3), savedAt: 3 } as never, { allowShrink: true });
    expect(await count("invoices")).toBe(3);
  });
});
