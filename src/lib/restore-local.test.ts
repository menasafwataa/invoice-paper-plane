import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * الاسترجاع على الموبايل — من غير سيرفر.
 *
 * الاسترجاع كان بيكتب على القاعدة، فملف النسخة الاحتياطية ما كانش بيرجّع حاجة على الموبايل نفسه،
 * وأي استرجاع بيعدّل بيانات الشركة على السيرفر. والبرنامج رايح يبقى محلي بالكامل: الاسترجاع لازم
 * يكتب في مرايا الجهاز اللي الشاشات بتقرا منها، وما يلمسش السيرفر ولا صف.
 */

const serverCalls: string[] = [];
vi.mock("@/integrations/supabase/client", () => {
  const handler: ProxyHandler<object> = {
    get(_t, prop) {
      serverCalls.push(String(prop));
      throw new Error(`الاسترجاع المحلي ممنوع ينادي السيرفر (${String(prop)})`);
    },
  };
  return { supabase: new Proxy({}, handler) };
});

const written: Array<{ userId: string; key: string; rows: unknown[]; savedAt: number }> = [];
// الموك لازم يغطي كل حاجة الكود بينادي عليها. `readOfflineEntry` اتضاف للكود بعد ما الموك اتكتب
// (restore-local.ts:91 بيقرا اللي اتكتب عشان يقول إيه اللي استقر على الجهاز)، والموك ما كانش
// بيعرّفه — فالاختبارات الأربعة كانت بتفشل على «الموك ناقص» مش على سلوك الاسترجاع. الموك بقى
// بيقرا من نفس المخزن اللي بيكتب فيه.
/**
 * **موك جزئي** (٣٠ ديسمبر ٢٠٢٦): الموك كان بيسرّح مفاتيحه هو بس، وكل مرة الاسترجاع يستعمل دالة جديدة
 * (`removeOfflineEntry` · `removeInvoiceDocumentsFor`) التستات تفشل بـ«No … export is defined on the
 * mock» — عيب في الموك مش في الكود. بقى بياخد الوحدة الحقيقية ويستبدل الكتابة/القراءة بس.
 */
vi.mock("@/lib/offline-cache", async (importOriginal) => (async (): Promise<Record<string, unknown>> => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  const __m = {
    writeOfflineEntry: vi.fn(async (userId: string, key: string, entry: { data: unknown; savedAt: number }) => {
      written.push({ userId, key, rows: Array.isArray(entry.data) ? entry.data : [entry.data], savedAt: entry.savedAt });
    }),
    readOfflineEntry: vi.fn(async (key: string, userId?: string | null) => {
      const mine = written.filter((w) => w.key === key && (!userId || w.userId === userId));
      const last = mine[mine.length - 1];
      if (!last) return undefined;
      return Array.isArray(last.rows) && last.rows.length === 1 ? last.rows[0] : last.rows;
    }),
    // **الاسترجاع بيمسح علامة «القاعدة جاهزة»** (`clearLocalDbReady`) — والموك كان بيخلّي النداء يرمي،
    // فالتستات تفشل بسبب الموك مش بسبب الكود (٣٠ ديسمبر ٢٠٢٦).
    removeOfflineEntry: vi.fn(async () => true),
    removeOfflineEntriesByPrefix: vi.fn(async () => 0),
  };
  return {
    ...actual,
    ...__m,
    removeInvoiceDocumentsFor: vi.fn(async () => 0),
    writeOfflineEntryAnyName: async (userId: string, name: string, entry: unknown) => {
      const base = String(name).split(":")[0] ?? "";
      for (const alias of base && base !== name ? [name, base] : [name]) {
        await (__m as any).writeOfflineEntry(userId, alias, entry);
      }
    },
    readOfflineEntryAnyName: async (name: string, uid?: string | null) => {
      const base = String(name).split(":")[0] ?? "";
      const aliases = base && base !== name ? [name, base] : [name];
      let first: unknown;
      let seen = false;
      for (const alias of aliases) {
        const row = await (__m as any).readOfflineEntry(alias, uid);
        if (row === undefined) continue;
        if (!seen) { first = row; seen = true; }
        if (!(Array.isArray(row) && row.length === 0)) return row;
      }
      return seen ? first : undefined;
    },
  };
})());

import { DEVICE_COPIES } from "./backup";
import { restoreToDevice } from "./restore-local";

const file = () => ({
  // كل جدول ليه مرايا على الجهاز موجود في الملف — الفاضي فاضي، مش ناقص.
  ...Object.fromEntries(Object.keys(DEVICE_COPIES).map((t) => [t, [] as unknown[]])),
  products: [{ id: "p1", name: "صنف" }],
  customers: [{ id: "c1", name: "عميل", opening_balance: 500 }],
  suppliers: [{ id: "s1", name: "مورد" }],
  invoices: [{ id: "i1", number: "CS-1", total: 300, paid_amount: 100 }],
  invoice_items: [{ id: "l1", invoice_id: "i1", product_name: "صنف", qty: 3 }],
  payments: [{ id: "pay1", amount: 100, party_type: "customer" }],
  app_settings: [{ store_name: "المندوب" }],
  companies: [{ id: "co1", name: "شركة" }],
  _meta: { version: 4, complete: true },
});

beforeEach(() => {
  written.length = 0;
  serverCalls.length = 0;
});

describe("الاسترجاع المحلي", () => {
  it("بيكتب كل جدول في مرايا الجهاز تحت مفتاحه الصح", async () => {
    const r = await restoreToDevice(file(), { userId: "u1" });
    const byKey = Object.fromEntries(written.map((w) => [w.key, w.rows]));
    expect(byKey["products"]).toEqual(file().products);
    expect(byKey["customers"]).toEqual(file().customers);
    expect(byKey["invoices"]).toEqual(file().invoices);
    expect(byKey["payments"]).toEqual(file().payments);
    expect(byKey["invoice_items"]).toEqual(file().invoice_items);
    expect(byKey["settings"]).toEqual([{ store_name: "المندوب" }]);
    expect(r.complete).toBe(true);
    expect(r.totalRows).toBe(7);
    expect(serverCalls).toEqual([]);
  });

  it("الملف ناقص جدول: بيقول اسمه، وما بيكتبش نسخة نص-نص", async () => {
    const partial = file();
    delete (partial as Record<string, unknown>)["payments"];
    const r = await restoreToDevice(partial, { userId: "u1" });
    // «مش في الملف» بقى ليه اسمه (`absentFromFile`) ومش خسارة — الخسارة لوحدها هي اللي تمنع «كامل»
    // (٣٠ ديسمبر ٢٠٢٦، قرار مينا).
    expect(r.absentFromFile).toContain("payments");
    expect(r.missing).not.toContain("payments");
    expect(r.complete).toBe(true);
    expect(written.some((w) => w.key === "payments")).toBe(false);
  });

  it("بيحسب الجداول اللي مالهاش مكان على الجهاز بدل ما يسيبها في الهوا", async () => {
    const r = await restoreToDevice(file(), { userId: "u1" });
    expect(r.skipped).toContain("companies");
    expect(r.skipped).not.toContain("invoices");
  });

  it("من غير مستخدم معروف ما بيكتبش حاجة", async () => {
    await expect(restoreToDevice(file(), { userId: "" })).rejects.toThrow();
    expect(written).toHaveLength(0);
  });

  it("الوقت اللي بيتكتب مع النسخة هو وقت الاسترجاع، عشان الشاشة تعرف إن ده ملف رجّعه بنفسه", async () => {
    const now = 1_700_000_000_000;
    await restoreToDevice(file(), { userId: "u1", now });
    expect(written.every((w) => w.savedAt === now)).toBe(true);
  });
});
