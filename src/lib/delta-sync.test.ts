import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * مزامنة الفرق: القرارات اللي بتحدد إيه اللي بينزل.
 *
 * الاختبارات دي مش عن الشبكة — عن **القرار**: إمتى نقول «مفيش جديد» (صفر تنزيل)، وإمتى ننزّل صفوف
 * (جديد أو تعديل أو حذف)، وإمتى نرجع للقراءة الكاملة. أي غلط هنا معناه قايمة ناقصة أو رقم غلط.
 */

type Row = { id: string; created_at: string; updated_at?: string | null };
type Answer = { data?: unknown; error?: { code?: string; message?: string } | null; count?: number | null };

let saved: Invoice[] = [];
let handler: (op: { table: string; select: string; head: boolean; eq: Record<string, string>; gt: [string, string] | null; limit: number | null }) => Answer;

vi.mock("./offline-cache", () => ({
  readSavedListLoose: async () => saved,
}));

vi.mock("@/integrations/supabase/client", () => {
  const builder = (table: string) => {
    const op = { table, select: "*", head: false, eq: {} as Record<string, string>, gt: null as [string, string] | null, limit: null as number | null };
    const chain: Record<string, unknown> = {
      select: (cols: string, opts?: { head?: boolean }) => {
        op.select = cols;
        op.head = !!opts?.head;
        return chain;
      },
      eq: (col: string, value: string) => {
        op.eq[col] = value;
        return chain;
      },
      gt: (col: string, value: string) => {
        op.gt = [col, value];
        return chain;
      },
      order: () => chain,
      limit: (n: number) => {
        op.limit = n;
        return chain;
      },
      abortSignal: () => chain,
      then: (resolve: (value: Answer) => unknown) => resolve(handler(op)),
    };
    return chain;
  };
  return { supabase: { from: (table: string) => builder(table) } };
});

import type { Invoice } from "./types";
const { invoicesDelta, itemsDelta, readDeltaMark, writeDeltaMark, resetDeltaCaches } = await import("./delta-sync");

const userId = "u1";

function mark(since: string) {
  writeDeltaMark(userId, "invoices", { since, col: "updated_at", count: 3 });
}

// الصفوف دي مش فواتير كاملة عن قصد: الدالة بتشتغل على `id` و`created_at` و`updated_at` بس، والاختبار
// بيمرّرها كـ`Invoice[]` عشان الشكل الحقيقي في التطبيق.
const savedRows = [
  { id: "a", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
  { id: "b", created_at: "2026-01-02T00:00:00Z", updated_at: "2026-01-02T00:00:00Z" },
  { id: "c", created_at: "2026-01-03T00:00:00Z", updated_at: "2026-01-03T00:00:00Z" },
];

beforeEach(() => {
  localStorage.clear();
  resetDeltaCaches();
  saved = [...savedRows] as unknown as Invoice[];
});

describe("invoicesDelta", () => {
  it("من غير عمود updated_at: قراءة كاملة، مفيش فرق", async () => {
    mark("2026-01-03T00:00:00Z");
    handler = (op) =>
      op.select === "updated_at" ? { error: { code: "42703", message: "column invoices.updated_at does not exist" } } : { data: [], count: 0 };
    const out = await invoicesDelta(userId, saved);
    expect(out.kind).toBe("full");
    if (out.kind === "full") expect(out.reason).toBe("no-updated-at");
  });

  it("من غير علامة: قراءة كاملة", async () => {
    handler = () => ({ data: [], count: 3 });
    const out = await invoicesDelta(userId, saved);
    expect(out.kind).toBe("full");
    if (out.kind === "full") expect(out.reason).toBe("no-mark");
  });

  it("العدّاد مطابق ومفيش جديد: صفر تنزيل", async () => {
    mark("2026-01-03T00:00:00Z");
    handler = (op) => (op.select === "updated_at" ? { data: [{ updated_at: "2026-01-03T00:00:00Z" }] } : { data: [], count: 3 });
    const out = await invoicesDelta(userId, saved);
    expect(out.kind).toBe("unchanged");
    if (out.kind === "unchanged") {
      expect(out.rows).toHaveLength(3);
      expect(out.bytes).toBe(0);
    }
  });

  it("فاتورة اتسجلت النهاردة بتاريخ قديم: بتنزل بالفرق", async () => {
    mark("2026-01-03T00:00:00Z");
    const backdated: Row = { id: "z", created_at: "2025-12-01T00:00:00Z", updated_at: "2026-01-04T00:00:00Z" };
    handler = (op) => {
      if (op.select === "updated_at") return { data: [{ updated_at: "2026-01-04T00:00:00Z" }] };
      if (op.gt) {
        expect(op.gt[0]).toBe("updated_at");
        expect(op.gt[1]).toBe("2026-01-03T00:00:00Z");
        return { data: [backdated], count: 4 };
      }
      return { data: [], count: 4 };
    };
    const out = await invoicesDelta(userId, saved);
    expect(out.kind).toBe("merged");
    if (out.kind === "merged") {
      expect(out.added).toBe(1);
      expect(out.rows.map((r) => r.id)).toContain("z");
      expect(out.rows).toHaveLength(4);
    }
  });

  it("صف اتشال من السيرفر: بيتشال من الجهاز (مش بيفضل ظاهر)", async () => {
    mark("2026-01-03T00:00:00Z");
    handler = (op) => {
      if (op.select === "updated_at") return { data: [{ updated_at: "2026-01-03T00:00:00Z" }] };
      if (op.gt) return { data: [], count: 2 };
      if (op.select === "id") return { data: [{ id: "a" }, { id: "b" }], count: 2 };
      return { data: [], count: 2 };
    };
    const out = await invoicesDelta(userId, saved);
    expect(out.kind).toBe("merged");
    if (out.kind === "merged") {
      expect(out.removed).toBe(1);
      expect(out.rows.map((r) => r.id)).toEqual(["b", "a"]);
    }
  });

  it("العدّاد مش مطابق بعد الدمج: قراءة كاملة", async () => {
    mark("2026-01-03T00:00:00Z");
    handler = (op) => {
      if (op.select === "updated_at") return { data: [{ updated_at: "2026-01-03T00:00:00Z" }] };
      if (op.gt) return { data: [], count: 9 };
      return { data: [], count: 9 };
    };
    const out = await invoicesDelta(userId, saved);
    expect(out.kind).toBe("full");
  });

  it("المندوب: العدّاد بيتفلتر بـcreated_by", async () => {
    mark("2026-01-03T00:00:00Z");
    const seen: Record<string, string> = {};
    handler = (op) => {
      if (op.select === "updated_at") return { data: [{ updated_at: "2026-01-03T00:00:00Z" }] };
      Object.assign(seen, op.eq);
      return { data: [], count: 3 };
    };
    await invoicesDelta(userId, saved, undefined, "rep-1");
    expect(seen["created_by"]).toBe("rep-1");
  });

  it("العلامة بتتخزن وتتقري بنفس العمود", async () => {
    mark("2026-01-03T00:00:00Z");
    const stored = readDeltaMark(userId, "invoices");
    expect(stored?.col).toBe("updated_at");
    expect(stored?.since).toBe("2026-01-03T00:00:00Z");
  });
});

/**
 * الحالات اللي العدّاد فيها مطابق والفرق مابيبانش: حذف صف وإضافة صف تاني، وتعديل صف من غير ما
 * العدد يتغيّر. دي أخطر من الإضافة العادية، لأن أي شرط «العدد زي ما هو = مفيش جديد» بيبلعها.
 */
describe("حذف + إضافة، وتعديل من غير تغيير العدد", () => {
  it("حذف A وإضافة C بنفس العدد: B و C يفضلوا، A يمشي", async () => {
    mark("2026-01-02T00:00:00Z");
    const savedCopy = saved;
    handler = (op) => {
      if (op.select === "updated_at") return { data: [{ updated_at: "2026-01-04T00:00:00Z" }] };
      if (op.head) return { count: 2 };
      if (op.select === "id") return { data: [{ id: "b" }, { id: "c" }] };
      return { data: [{ id: "c", created_at: "2026-01-04T00:00:00Z", updated_at: "2026-01-04T00:00:00Z" }] };
    };
    const out = await invoicesDelta(userId, savedCopy);
    expect(out.kind).toBe("merged");
    if (out.kind === "merged") {
      expect(out.rows.map((r) => r.id).sort()).toEqual(["b", "c"]);
      expect(out.removed).toBe(1);
    }
  });

  it("تعديل صف موجود من غير تغيير العدد: التعديل بيوصل", async () => {
    mark("2026-01-02T00:00:00Z");
    const savedCopy = saved;
    handler = (op) => {
      if (op.select === "updated_at") return { data: [{ updated_at: "2026-01-05T00:00:00Z" }] };
      if (op.head) return { count: 3 };
      if (op.select === "id") return { data: [{ id: "a" }, { id: "b" }, { id: "c" }] };
      // a اتعدّل: نفس الـid، نفس العدد، وقت أحدث
      return { data: [{ id: "a", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-05T00:00:00Z", total: 999 }] };
    };
    const out = await invoicesDelta(userId, savedCopy);
    expect(out.kind).toBe("merged");
    if (out.kind === "merged") {
      const a = out.rows.find((r) => r.id === "a") as unknown as { total?: number };
      expect(a.total).toBe(999);
      expect(out.rows).toHaveLength(3);
    }
  });
});

describe("بنود الفواتير (itemsDelta)", () => {
  const item = (id: string, updated: string) => ({ id, created_at: updated, updated_at: updated });
  beforeEach(() => {
    localStorage.clear();
    resetDeltaCaches();
    saved = [] as unknown as Invoice[];
    writeDeltaMark(userId, "invoice_items", { since: "2026-01-02T00:00:00Z", col: "updated_at", count: 2 });
  });

  it("مفيش تغيير: صفر تنزيل", async () => {
    const savedItems = [item("x", "2026-01-01T00:00:00Z"), item("y", "2026-01-02T00:00:00Z")];
    handler = (op) => (op.select === "updated_at" ? { data: [{ updated_at: "2026-01-02T00:00:00Z" }] } : op.head ? { count: 2 } : { data: [] });
    const out = await itemsDelta(userId, savedItems);
    expect(out.kind).toBe("unchanged");
  });

  it("بند اتعدّل من غير تغيير العدد: التعديل بيوصل", async () => {
    const savedItems = [item("x", "2026-01-01T00:00:00Z"), item("y", "2026-01-02T00:00:00Z")];
    handler = (op) => {
      if (op.select === "updated_at") return { data: [{ updated_at: "2026-01-06T00:00:00Z" }] };
      if (op.head) return { count: 2 };
      if (op.select === "id") return { data: [{ id: "x" }, { id: "y" }] };
      return { data: [{ ...item("x", "2026-01-06T00:00:00Z"), qty: 3 }] };
    };
    const out = await itemsDelta(userId, savedItems);
    expect(out.kind).toBe("merged");
    if (out.kind === "merged") {
      expect((out.rows.find((r) => r.id === "x") as unknown as { qty?: number }).qty).toBe(3);
      expect(out.rows).toHaveLength(2);
    }
  });

  it("حذف بند وإضافة بند بنفس العدد", async () => {
    const savedItems = [item("x", "2026-01-01T00:00:00Z"), item("y", "2026-01-02T00:00:00Z")];
    handler = (op) => {
      if (op.select === "updated_at") return { data: [{ updated_at: "2026-01-07T00:00:00Z" }] };
      if (op.head) return { count: 2 };
      if (op.select === "id") return { data: [{ id: "y" }, { id: "z" }] };
      return { data: [item("z", "2026-01-07T00:00:00Z")] };
    };
    const out = await itemsDelta(userId, savedItems);
    expect(out.kind).toBe("merged");
    if (out.kind === "merged") {
      expect(out.rows.map((r) => r.id).sort()).toEqual(["y", "z"]);
      expect(out.removed).toBe(1);
    }
  });

  it("من غير عمود updated_at: قراءة كاملة (fallback)", async () => {
    const savedItems = [item("x", "2026-01-01T00:00:00Z")];
    handler = (op) =>
      op.select === "updated_at" ? { error: { code: "42703", message: "column invoice_items.updated_at does not exist" } } : { data: [], count: 1 };
    const out = await itemsDelta(userId, savedItems);
    expect(out.kind).toBe("full");
  });
});
