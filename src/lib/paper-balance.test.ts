import { describe, expect, it } from "vitest";
import { formatCopyTime } from "./paper-balance";
import { invoiceHtml } from "./share";
import type { Invoice } from "./types";

describe("a balance from the copy on the device", () => {
  it("shows the time for today and the day for an earlier one", () => {
    const now = new Date(2026, 11, 8, 13, 0);
    expect(formatCopyTime(new Date(2026, 11, 8, 9, 58).getTime(), now)).toBe("09:58");
    expect(formatCopyTime(new Date(2026, 11, 6, 9, 58).getTime(), now)).toBe("06/12 09:58");
  });
  it("is marked on the paper, never printed as fresh", () => {
    const inv = { id: "i", number: "1", invoice_type: "cash_sale", party_id: "p", party_name: "x", total: 200, paid_amount: 200, subtotal: 200, discount: 0, created_at: "2026-12-08T10:00:00Z", invoice_items: [] } as unknown as Invoice;
    const bal = { previous: 50, effect: 0, remaining: 0, current: 50, asOf: "09:58" };
    for (const paper of ["a4", "thermal80"] as const) {
      const html = invoiceHtml(inv, [], null, bal, paper);
      expect(html).toContain("نسخة على الجهاز بتاريخ 09:58");
    }
    expect(invoiceHtml(inv, [], null, { previous: 50, effect: 0, remaining: 0, current: 50 }, "a4")).not.toContain("نسخة على الجهاز");
  });
});
