import { describe, expect, it } from "vitest";
import { pendingInvoiceParties } from "./pending";
import type { QueuedInvoice } from "./offline-queue";
import type { Party } from "./types";

/**
 * عميل مكتوب في فاتورة لسه في الطابور: لازم يظهر في «العملاء» من الطابور، معلّم «لسه ما اترفعش».
 * (مينا كتب عميل، فتح العملاء، مش لاقيه — 15 ديسمبر 2026.)
 */

const queued = (name: string | null, type = "credit_sale", partyId: string | null = null, localId = "q1") =>
  ({
    localId,
    kind: "new",
    createdAt: 1_767_000_000_000,
    branchId: null,
    invoice: { invoice_type: type, party_name: name, party_id: partyId },
    items: [],
  }) as unknown as QueuedInvoice;

const party = (name: string) => ({ id: "p-" + name, name }) as unknown as Party;

describe("عملاء الطابور", () => {
  it("عميل جديد في فاتورة مستنية يظهر ومعلّم pending", () => {
    const rows = pendingInvoiceParties([queued("سيد التست")], [party("عميل أ")], "customers");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.name).toBe("سيد التست");
    expect(rows[0]!.pending).toBe(true);
  });

  it("اسم موجود بالفعل مايتكررش", () => {
    expect(pendingInvoiceParties([queued("عميل أ")], [party("عميل أ")], "customers")).toHaveLength(0);
  });

  it("فاتورة مربوطة بعميل معروف ما تضيفش صف", () => {
    expect(pendingInvoiceParties([queued("عميل أ", "credit_sale", "p-1")], [], "customers")).toHaveLength(0);
  });

  it("اسم واحد في فاتورتين مستنيين يظهر مرة واحدة", () => {
    const rows = pendingInvoiceParties([queued("سيد التست", "credit_sale", null, "q1"), queued("سيد التست", "cash_sale", null, "q2")], [], "customers");
    expect(rows).toHaveLength(1);
  });

  it("فاتورة شراء تروح للموردين مش للعملاء", () => {
    expect(pendingInvoiceParties([queued("مورد جديد", "purchase")], [], "customers")).toHaveLength(0);
    expect(pendingInvoiceParties([queued("مورد جديد", "purchase")], [], "suppliers")).toHaveLength(1);
  });
});
