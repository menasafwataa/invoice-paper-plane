import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

/**
 * Mena opened an invoice with no signal and the four-line account block (الحساب السابق / الإجمالي /
 * المدفوع / الباقي) was gone: the page said «حساب العميل بيتحسب أول ما بياناته توصل». The block only
 * rendered when the server answered for the customer's invoices, so offline it disappeared — and
 * offline is where he writes most of his invoices.
 */
const PAGE = readFileSync("src/routes/_authenticated/invoice.$id.tsx", "utf8");

describe("the customer account block on an invoice", () => {
  it("is not gated on the server answering for the customer's invoices", () => {
    const ready = PAGE.slice(PAGE.indexOf("const sideList ="), PAGE.indexOf("const balAsOf"));
    expect(ready).not.toContain("partyInvoicesFromCopy");
    // It used to require the party's OWN saved copy (`!partyInvoicesMissing`). Offline that copy
    // exists only for a party whose statement was opened before, so the block said «غير متاح» about
    // a customer whose invoices were in the company list the download fills (Mena, 14 December 2026).
    expect(ready).not.toContain("!partyInvoicesMissing");
    // The rule moved into one named function so the screen, the paper and the tests cannot drift:
    // which piece is missing decides the sentence, and a sale only needs the customers list.
    expect(ready).toContain("const balanceGap = balanceGapFor({");
    expect(ready).toContain("const balanceReady = !balanceGap;");
    expect(PAGE).toContain("partyRowsKnown(");
  });

  it("refuses to read a list with no copy on the device as zero", () => {
    // A list that answers empty because nothing was downloaded must never read as zero: the side
    // this invoice needs and the receipts list are both checked by name.
    expect(PAGE).toContain('!isNotLoaded(sideList)');
    expect(PAGE).toContain('const paymentsReady = paymentsRead.data !== undefined && !isNotLoaded("payments");');
  });

  it("says the balance is unavailable instead of promising a download", () => {
    expect(PAGE).toContain("الرصيد غير متاح — حساب العميل مش محفوظ على الجهاز.");
    expect(stripComments(PAGE)).not.toContain("حساب العميل بيتحسب أول ما بياناته توصل");
  });

  it("counts a queued invoice and a queued voucher in the balance", () => {
    expect(PAGE).toContain("applyQueuedPaymentWrites(paymentsRead.data ?? [], writes)");
    expect(PAGE).toContain("pendingAsInvoices(queue).filter((i) => i.party_id === invoice.party_id");
  });
});
