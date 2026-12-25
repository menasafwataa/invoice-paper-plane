import { beforeEach, describe, expect, it } from "vitest";
import { restoreBackup } from "./backup";
import { readOfflineEntry, resetOfflineCacheForTests } from "./offline-cache";
import { setLocalOnly } from "./local-only";
import { filterRowsForRep } from "./rep-scope";

/**
 * **دورة الاستعادة كوحدة** (٢٥ ديسمبر ٢٠٢٦، مراجع vc307).
 *
 * المقاس على الجهاز: بعد استعادة `b300`، القايمة قالت «٠ سند» و«فيه ٤ سند برّاها»، و`created_at`
 * MISSING في الأربعة، و`qty` = ٠، وفتح فاتورة مسترجعة قال «الفاتورة مش موجودة على الجهاز».
 *
 * السبب: **اللي بيكتب مش اللي بيقرا** — الاستعادة كانت بتكتب بـ`lastUserId()` والقرّاء بيدوّروا
 * على `storedUserId() ?? lastUser()`. والاختبار ده بيقيس الدورة كلها: ملف → استعادة → قراءة بنفس
 * دالة الشاشات → نفس الصفوف بنفس الحقول.
 */
const USER = "u-restore-cycle";

const file = {
  _meta: { exported_at: "2026-12-24T10:00:00.000Z" },
  invoices: [
    {
      id: "inv-1",
      number: "00004",
      invoice_type: "cash_sale",
      party_id: null,
      party_name: null,
      subtotal: 200,
      discount: 0,
      total: 200,
      paid_amount: 200,
      notes: null,
      created_at: "2026-12-20T09:00:00.000Z",
    },
  ],
  payments: [
    { id: "pay-1", party_type: "customer", party_id: "c1", party_name: "عميل", amount: 100, direction: "in", method: "نقدي" },
  ],
  products: [{ id: "pr-1", name: "بطاطس", price: 10, qty: 57 }],
};

beforeEach(() => {
  localStorage.clear();
  setLocalOnly(true);
  localStorage.setItem("ocache-v2:last", USER);
  resetOfflineCacheForTests();
});

describe("استعادة ملف على جهاز محلي", () => {
  it("بترجّع أعداد لكل جدول — مش رقم واحد", async () => {
    const r = await restoreBackup(JSON.parse(JSON.stringify(file)));
    expect(r.counts).toMatchObject({ invoices: 1, payments: 1, products: 1 });
  });

  it("واللي اتكتب هو اللي بيتقرا — نفس الدالة اللي الشاشات بتستخدمها", async () => {
    const r = await restoreBackup(JSON.parse(JSON.stringify(file)));
    expect(r.readBack).toEqual(r.counts);
  });

  it("الفاتورة المسترجعة بتتقرا من القايمة — بكل حقولها", async () => {
    await restoreBackup(JSON.parse(JSON.stringify(file)));
    const list = await readOfflineEntry<Array<Record<string, unknown>>>("invoices", USER);
    expect(list).toHaveLength(1);
    expect(list![0]!["id"]).toBe("inv-1");
    expect(list![0]!["created_at"]).toBe("2026-12-20T09:00:00.000Z");
  });

  it("والسند بياخد created_at من وقت تصدير النسخة لو ناقص", async () => {
    await restoreBackup(JSON.parse(JSON.stringify(file)));
    const list = await readOfflineEntry<Array<Record<string, unknown>>>("payments", USER);
    expect(list).toHaveLength(1);
    expect(list![0]!["created_at"]).toBe("2026-12-24T10:00:00.000Z");
  });

  it("وكمية الصنف هي اللي في الملف — مش صفر", async () => {
    await restoreBackup(JSON.parse(JSON.stringify(file)));
    const list = await readOfflineEntry<Array<Record<string, unknown>>>("products", USER);
    expect(list![0]!["qty"]).toBe(57);
  });
});

/**
 * **اللي بيكتب هو اللي بيقرا** (٢٥ ديسمبر ٢٠٢٦): الجهاز عليه جلسة محلية و`ocache-v2:last` لسه على
 * حساب قديم. القرّاء بيدوّروا على الجلسة، فالاستعادة لازم تكتب هناك — وإلا الصفوف تتحفظ في مخزن
 * محدش بيقرا منه: «٠ سند» والصفوف موجودة.
 */
describe("جلسة على الجهاز ومستخدم أخير مختلف", () => {
  it("الاستعادة بتكتب لمستخدم الجلسة — نفس اللي القوايم بتقرا بيه", async () => {
    const sessionUser = "u-session";
    localStorage.setItem("sb-local-auth-token", JSON.stringify({ user: { id: sessionUser } }));
    localStorage.setItem("ocache-v2:last", "u-old");
    const r = await restoreBackup(JSON.parse(JSON.stringify(file)));
    expect(r.counts).toMatchObject({ invoices: 1 });
    const asSession = await readOfflineEntry<unknown[]>("invoices", sessionUser);
    expect(asSession).toHaveLength(1);
  });
});

/**
 * **الصف المستورد لازم يبان في القايمة** (٢٥ ديسمبر ٢٠٢٦، مراجع vc313: «٠ سند» والصفوف في الكاش).
 */
describe("الصف المستورد مالكه اللي استرجع", () => {
  it("السند المستورد بياخد created_by = مستخدم الاستعادة", async () => {
    setLocalOnly(true);
    await restoreBackup(JSON.parse(JSON.stringify(file)));
    const rows = await readOfflineEntry<Array<Record<string, unknown>>>("payments", USER);
    expect(rows![0]!["created_by"]).toBe(USER);
  });
  it("وبيعدّي فلتر المندوب بدل ما يتشال", async () => {
    setLocalOnly(true);
    await restoreBackup(JSON.parse(JSON.stringify(file)));
    const rows = await readOfflineEntry<Array<Record<string, unknown>>>("payments", USER);
    const visible = filterRowsForRep(rows as never[], { filtering: true, userId: USER });
    expect(visible).toHaveLength(1);
  });
});
