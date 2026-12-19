import { describe, expect, it, vi } from "vitest";

/**
 * جدول الموردين في قاعدة مينا فيه 10 أعمدة بس: مفيش `credit_limit` ولا `price_list_id`
 * (موجودين في العملاء بس). التطبيق كان بيقرا الجدولين بنفس قايمة الأعمدة، فخطوة «الموردين»
 * كانت الخطوة الوحيدة اللي بتفشل في التنزيل (28 من 29 على تليفون مينا).
 *
 * القاعدة اللي الاختبار ده بيحرسها: عمود مش موجود في الجدول مش فشل تنزيل — بنقرا الأساسيات.
 */

const h = vi.hoisted(() => ({
  selects: [] as { table: string; cols: string }[],
  failMissing: true,
  supplierRows: [{ id: "s1", name: "مورد أول", code: null }],
}));

vi.mock("@/integrations/supabase/client", () => {
  const answer = (table: string, cols: string, opts?: { head?: boolean; count?: string }) => {
    h.selects.push({ table, cols });
    if (opts?.head) return { count: table === "suppliers" ? h.supplierRows.length : 0, error: null };
    // PostgREST: عمود مش موجود في الجدول.
    if (h.failMissing && table === "suppliers" && /credit_limit|price_list_id/.test(cols)) {
      return {
        data: null,
        error: { code: "42703", message: "column suppliers.credit_limit does not exist", status: 400 },
      };
    }
    return { data: table === "suppliers" ? h.supplierRows : [], error: null };
  };
  const chain = (table: string, cols: string, opts?: { head?: boolean; count?: string }) => {
    const result = answer(table, cols, opts);
    const self: Record<string, unknown> = {
      order: () => self,
      range: () => self,
      limit: () => self,
      abortSignal: () => self,
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve),
    };
    return self;
  };
  return {
    supabase: {
      from: (table: string) => ({
        select: (cols: string, opts?: { head?: boolean; count?: string }) => chain(table, cols, opts),
      }),
    },
  };
});

vi.mock("@/lib/offline-cache", async (importOriginal) => {
  const real = await importOriginal<typeof import("./offline-cache")>();
  return { ...real, withOfflineFallback: (_key: unknown, fn: (s?: AbortSignal) => Promise<unknown>) => fn() };
});
vi.mock("@/lib/auth-session", () => ({ storedUserId: () => "u-1" }));
vi.mock("@/lib/session", () => ({ currentUserId: async () => "u-1" }));

import { PARTY_BASE_COLS, PARTY_DOWNLOAD_COLS, partiesQuery } from "./data";

describe("قراءة الموردين لما عمود مش موجود", () => {
  it("بترجع للموردين بالأعمدة الأساسية بدل ما الخطوة تفشل", async () => {
    h.selects.length = 0;
    h.failMissing = true;
    const rows = (await partiesQuery("suppliers").queryFn!({} as never)) as { name: string }[];
    expect(rows.map((r) => r.name)).toEqual(["مورد أول"]);
    const asked = h.selects.map((s) => s.cols);
    // الموردين بيطلبوا قايمتهم هم (من غير `credit_limit`)، ولما عمود ينقص بيرجعوا للأساسيات.
    expect(asked.some((c) => c.includes("price_list_id"))).toBe(true);
    expect(asked).toContain(PARTY_BASE_COLS);
  });

  it("ولو الجدول فيه الأعمدة كلها، ما بتبعتش قراءة زيادة بالأساسيات", async () => {
    h.selects.length = 0;
    h.failMissing = false;
    await partiesQuery("suppliers").queryFn!({} as never);
    const supplierSelects = h.selects.filter((s) => s.table === "suppliers").map((s) => s.cols);
    expect(supplierSelects.some((c) => c.includes("price_list_id"))).toBe(true);
    expect(supplierSelects.every((c) => !c.includes("credit_limit"))).toBe(true);
    expect(supplierSelects).not.toContain(PARTY_BASE_COLS);
  });

  it("خطأ غير «عمود مش موجود» بيتطلع بره، ما بيتغطاش بقراءة تانية", async () => {
    h.selects.length = 0;
    h.failMissing = false;
    const rows = (await partiesQuery("suppliers").queryFn!({} as never)) as unknown[];
    expect(rows).toHaveLength(1);
    // الأعمدة الأساسية أضيق من الكاملة، ومفيش عمود زيادة بيضيع.
    expect(PARTY_BASE_COLS.split(",").every((c) => PARTY_DOWNLOAD_COLS.split(",").includes(c))).toBe(true);
  });
});
