import { describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpc(...args),
    auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) },
  },
}));

import { saveInvoice, saveInvoiceOnce, NoRowBackError } from "./data";

describe("الفاتورة: مفيش «تم» من غير صف راجع", () => {
  it("saveInvoice: رد فاضي = فشل", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(saveInvoice({} as never, [])).rejects.toBeInstanceOf(NoRowBackError);
  });

  it("saveInvoice: صف راجع = نجاح", async () => {
    rpc.mockResolvedValueOnce({ data: { id: "inv-1" }, error: null });
    await expect(saveInvoice({} as never, [])).resolves.toEqual({ id: "inv-1" });
  });

  it("saveInvoiceOnce: رد فاضي = فشل", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(saveInvoiceOnce({} as never, [], "c1")).rejects.toBeInstanceOf(NoRowBackError);
  });

  it("saveInvoiceOnce: صف راجع = نجاح", async () => {
    rpc.mockResolvedValueOnce({ data: { id: "inv-2" }, error: null });
    await expect(saveInvoiceOnce({} as never, [], "c2")).resolves.toEqual({ id: "inv-2" });
  });
});
