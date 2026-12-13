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

describe("the draft opens without the lists the phone never downloaded", () => {
  it("treats every list the draft needs as best effort in the loader", () => {
    for (const q of [
      "promotionsQuery()",
      'partiesQuery("customers")',
      'partiesQuery("suppliers")',
      "settingsQuery()",
      "quotationsQuery()",
    ]) {
      expect(SOURCE).toContain(`ensureQueryData(${q}).catch(`);
    }
  });

  it("reads those lists without suspending the screen on them", () => {
    for (const q of [
      "promotionsQuery()",
      'partiesQuery("customers")',
      'partiesQuery("suppliers")',
      "settingsQuery()",
      "quotationsQuery()",
      "teamQuery()",
    ]) {
      expect(SOURCE).not.toContain(`useSuspenseQuery(${q})`);
    }
    // An empty list is the answer when the list is not on the phone: the draft still draws.
    expect(SOURCE).toContain("const { data: promos = [] } = useQuery(promotionsQuery());");
    // The two party lists carry what the queue still holds, so the picker has a customer made with
    // no connection. Still a plain read: the draft never waits on them.
    // Read with their state, not only their rows: the note under the name box has to know whether
    // the list was read before it says a customer is new. Still a plain read - the draft never
    // waits on them.
    expect(SOURCE).toContain('const customersQuery = useQuery(partiesQuery("customers"));');
    expect(SOURCE).toContain('const suppliersQuery = useQuery(partiesQuery("suppliers"));');
    expect(SOURCE).toContain("const serverCustomers = customersQuery.data ?? [];");
    expect(SOURCE).toContain("const serverSuppliers = suppliersQuery.data ?? [];");
    expect(SOURCE).toContain("const { data: quotations = [] } = useQuery(quotationsQuery());");
    // Settings have no empty list to fall back to: a paper still needs a currency and a price mode.
    expect(SOURCE).toContain("const settings = storedSettings ?? EMPTY_SETTINGS;");
  });
});
