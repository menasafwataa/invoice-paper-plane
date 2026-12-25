import { beforeEach, describe, expect, it } from "vitest";
import { readQueue } from "./offline-queue";
import type { QueuedInvoice } from "./offline-queue";

/**
 * **الطابور ما يضيعش لما الشركة تبقى مش معروفة** (٢٥ ديسمبر ٢٠٢٦، مراجع vc305).
 *
 * المفتاح `oqueue-v2:<user>:<company>`. النقل من `none` للشركة كان موجود، والاتجاه التاني لأ.
 * فصفوف اتكتبت والشركة معروفة، وبعد الاسترجاع الشركة بقت `none` — والصفوف فضلت في مفتاح مش بيتقرا:
 * مش في قايمة، ولا في رصيد، ولا ليها زرار مسح.
 */
const USER = "u-queue-scope";

const row = (localId: string, party: string): QueuedInvoice =>
  ({
    localId,
    createdAt: Date.now(),
    kind: "create",
    invoice: {
      invoice_type: "credit_sale",
      party_id: party,
      party_name: "عميل",
      subtotal: 1000,
      discount: 0,
      extra_charges: [],
      total: 1000,
      paid_amount: 0,
      notes: null,
      created_at: "2026-12-25T08:00:00Z",
    },
    items: [],
  }) as unknown as QueuedInvoice;

beforeEach(() => localStorage.clear());

describe("طابور اتكتب والشركة معروفة، والشركة بقت مجهولة", () => {
  it("الصفوف بتتقرا — مش تختفي", () => {
    localStorage.setItem(`oqueue-v2:${USER}:local-company-1`, JSON.stringify([row("a", "c1"), row("b", "c2")]));
    // مفيش نطاق مخزّن ⇒ cacheScope = "none"
    const q = readQueue(USER);
    expect(q.map((x) => x.localId).sort()).toEqual(["a", "b"]);
  });

  it("وبتتنقل للمفتاح الحالي — مش نسخة في مكانين", () => {
    localStorage.setItem(`oqueue-v2:${USER}:local-company-1`, JSON.stringify([row("a", "c1")]));
    readQueue(USER);
    expect(localStorage.getItem(`oqueue-v2:${USER}:none`)).toContain("a");
    expect(localStorage.getItem(`oqueue-v2:${USER}:local-company-1`)).toBeNull();
  });

  it("والشركة لو معروفة، طابور شركة تانية ما بيتقراش", () => {
    localStorage.setItem(`oqueue-v2:${USER}:local-company-1`, JSON.stringify([row("a", "c1")]));
    localStorage.setItem(`oqueue-v2:${USER}:local-company-2`, JSON.stringify([row("b", "c2")]));
    // النطاق المخزّن = الشركة ١ (نفس مفتاح scope.ts)
    localStorage.setItem(`scope-v1:${USER}`, JSON.stringify({ company_id: "local-company-1", branch_id: "b" }));
    const q = readQueue(USER);
    expect(q.map((x) => x.localId)).toEqual(["a"]);
  });
});
