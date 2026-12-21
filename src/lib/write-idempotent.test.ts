// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./data", () => ({}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } } }));
vi.mock("./session", () => ({ currentUserId: async () => "u1" }));
vi.mock("./auth-session", () => ({ storedUserId: () => "u1" }));
vi.mock("./local-payments", () => ({ markPaymentSyncFailed: async () => undefined, markPaymentSynced: async () => undefined, rememberLocalPayment: async () => undefined }));
vi.mock("./local-only", () => ({ isLocalOnly: () => true, mayPush: () => false }));

import { readWrites, writeOrQueue } from "./write-queue";

describe("إعادة المحاولة بنفس المعرّف ما بتسجّلش مرتين", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("نفس clientId مرتين = صف واحد", async () => {
    const args = { party_type: "customer" as const, party_id: "p1", party_name: "عميل", amount: 100, notes: null, method: "نقدي", reference: null, group_id: null, invoice_id: null };
    expect(await writeOrQueue({ op: "payment", clientId: "fixed-1", args })).toBe("saved");
    expect(await writeOrQueue({ op: "payment", clientId: "fixed-1", args })).toBe("saved");
    expect(readWrites("u1")).toHaveLength(1);
  });

  it("من غير clientId: كل نداء صف لوحده (السلوك القديم)", async () => {
    const args = { party_type: "customer" as const, party_id: "p1", party_name: "عميل", amount: 100, notes: null, method: "نقدي", reference: null, group_id: null, invoice_id: null };
    await writeOrQueue({ op: "payment", args });
    await writeOrQueue({ op: "payment", args });
    expect(readWrites("u1")).toHaveLength(2);
  });
});
