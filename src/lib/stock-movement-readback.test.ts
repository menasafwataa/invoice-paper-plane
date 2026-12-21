import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const insert = vi.hoisted(() => vi.fn());

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ insert: (...args: unknown[]) => insert(...args) }),
    rpc: async () => ({ data: null, error: null }),
    auth: { getSession: async () => ({ data: { session: null } }) },
  },
}));

import { saveStockMovement, NoRowBackError } from "./data";

describe("حركة المخزون: مفيش نجاح من غير صف راجع", () => {
  it("رد فاضي = فشل", async () => {
    insert.mockReturnValueOnce({ select: async () => ({ data: null, error: null }) });
    await expect(
      saveStockMovement({ productId: "p1", before: 0, after: 5, kind: "opening" } as never),
    ).rejects.toBeInstanceOf(NoRowBackError);
  });

  it("صف راجع = نجاح", async () => {
    insert.mockReturnValueOnce({ select: async () => ({ data: [{ id: "m1" }], error: null }) });
    await expect(
      saveStockMovement({ productId: "p1", before: 0, after: 5, kind: "opening" } as never),
    ).resolves.toBeUndefined();
  });

  it("خطأ القاعدة بيطلع، مش بيتاكل", async () => {
    insert.mockReturnValueOnce({ select: async () => ({ data: null, error: new Error("boom") }) });
    await expect(
      saveStockMovement({ productId: "p1", before: 0, after: 5, kind: "opening" } as never),
    ).rejects.toThrow("boom");
  });
});

describe("الرصيد الافتتاحي: الحركة بتتكتب أو العملية تفشل، مفيش نص-نجاح", () => {
  it("مسار الافتتاحي بينتظر الكتابة من غير catch بياكل الخطأ", () => {
    const src = readFileSync("src/lib/write-queue.ts", "utf8");
    const at = src.indexOf('kind: "opening"');
    expect(at).toBeGreaterThan(-1);
    const tail = src.slice(at, at + 400);
    expect(tail).toContain("await saveStockMovement");
    expect(tail).not.toContain(".catch(() => undefined)");
  });
});
