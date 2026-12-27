import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **المستند المحلي ما يتسجّلش بلا فرع** (٢٧ ديسمبر ٢٠٢٦، نسخة مينا: كل مستندات ٢٦ ديسمبر
 * `branch_id: null` فالتقرير طلع أصفار).
 *
 * الاحتياطي التالت: لو نطاق الجلسة ونسخة الفروع الاتنين فاضيين، الفرع بييجي من آخر صف في طابور
 * الجهاز فيه فرع — المستندات نفسها هي الدليل الأخير.
 */
vi.mock("./scope", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  activeBranchId: () => null,
  activeCompanyId: () => null,
  knownBranches: () => [],
}));
vi.mock("./auth-session", () => ({ storedUserId: () => "u1" }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => ({}), auth: {} } }));

import { stampBranch } from "./write-queue";

describe("فرع المستند المحلي", () => {
  beforeEach(() => localStorage.clear());

  it("مفيش نطاق ومفيش نسخة فروع ⇒ الفرع من آخر صف في الطابور", () => {
    localStorage.setItem(
      "owrites-v1:u1",
      JSON.stringify([
        { id: "w1", op: "invoice", createdAt: 1, branchId: "dd876212-a00d-4461-9b7c-d26ce51777db" },
        { id: "w2", op: "invoice", createdAt: 2, branchId: null },
      ]),
    );
    expect(stampBranch().branchId).toBe("dd876212-a00d-4461-9b7c-d26ce51777db");
  });

  it("مفيش أي فرع في أي مكان ⇒ بلا فرع (مش فرع مخترع)", () => {
    localStorage.setItem("owrites-v1:u1", JSON.stringify([{ id: "w1", op: "invoice", createdAt: 1, branchId: null }]));
    expect(stampBranch().branchId).toBeUndefined();
  });
});
