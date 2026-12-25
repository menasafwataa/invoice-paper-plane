import { describe, expect, it } from "vitest";
import { withPendingRows } from "./data";
import { pendingAsInvoices } from "./pending";
import type { QueuedInvoice } from "./offline-queue";
import type { Invoice } from "./types";

/**
 * **القايمة لازم تشوف الطابور** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع على vc316).
 *
 * بعد استرجاع `b300` (١٢ فاتورة)، فاتورة نقدية جديدة (`L-CS-00011` · ٥٠٠ · مدفوعة) اتكتبت في
 * الطابور، والصف كان في الكاش (`has11: true`)، والقايمة قالت «صفوف النهاردة = ٠» — لأن الفرع المحلي
 * كان بيقرا مرآة `invoices` بس، والعلامة بتتكتب بعدد المرآة (١٢).
 */
const saved = Array.from({ length: 12 }, (_, i) => ({ id: `inv-${i}`, number: `0000${i}` }) as unknown as Invoice);

const queued = [
  {
    localId: "L-CS-00011",
    createdAt: Date.now(),
    kind: "create",
    invoice: { invoice_type: "cash_sale", total: 500, paid_amount: 500, party_id: null },
    items: [],
  },
] as unknown as QueuedInvoice[];

describe("قايمة الفواتير في الوضع المحلي", () => {
  it("بتضم الفاتورة اللي في الطابور — مش المرآة بس", () => {
    const merged = withPendingRows(saved, pendingAsInvoices(queued) as unknown as Invoice[]);
    expect(merged).toHaveLength(13);
    expect(merged.some((row) => row.id === "L-CS-00011")).toBe(true);
  });

  it("وما بتكررش صف محفوظ أصلاً بنفس المعرّف", () => {
    const pending = pendingAsInvoices(queued) as unknown as Invoice[];
    const merged = withPendingRows([...saved, { id: "L-CS-00011" } as unknown as Invoice], pending);
    expect(merged.filter((row) => row.id === "L-CS-00011")).toHaveLength(1);
  });
});
