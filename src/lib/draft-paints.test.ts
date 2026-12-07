import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Both faces Mena saw — «الصفحة دي محتاجة نت» and «تعذر تحميل الصفحة» — were the same defect: the
 * invoice screen would not paint until the whole history arrived. A slow or failed history query
 * must cost the history, never the draft.
 */
const SOURCE = readFileSync("src/routes/_authenticated/new-invoice.tsx", "utf8");

describe("the invoice draft paints before the history", () => {
  it("treats the invoice and payment history as best effort in the loader", () => {
    expect(SOURCE).toContain("ensureQueryData(invoicesQuery()).catch(");
    expect(SOURCE).toContain("ensureQueryData(paymentsQuery()).catch(");
  });

  it("reads the history without suspending the screen on it", () => {
    expect(SOURCE).toContain("const invoices = invoiceRows ?? [];");
    expect(SOURCE).not.toContain("const invoices = useInvoicesWithPending();");
  });
});
