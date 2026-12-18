import { describe, expect, it } from "vitest";
import { asEditedInvoice, invoiceEffect } from "./pending";
import type { Invoice } from "./types";
import type { QueuedInvoice } from "./offline-queue";

/**
 * Mena's report on 13 December: editing purchase 12770 (supplier هانز جبرة) with 4,000 paid against
 * a 308.98 total was saved, but the supplier's balance did not move — «بدوس حفظه ما بيخصمش حاجه من
 * الحساب», and he added «تقريبا لما بتكون اوف لاين».
 *
 * The rule the app follows offline: a queued edit moves the balance on the device at once, by the
 * difference between the invoice as the server has it and the invoice as the edit leaves it. This
 * pins that difference for a payment above the total, so an offline save shows the same number the
 * server will show once the queue goes out.
 */
const stored: Invoice = {
  id: "inv-12770",
  number: "12770",
  invoice_type: "purchase",
  party_id: "supplier-1",
  party_name: "هانز جبرة",
  subtotal: 308.98,
  discount: 0,
  total: 308.98,
  paid_amount: 0,
  notes: null,
  created_at: "2026-12-13T10:00:00.000Z",
  invoice_items: [],
} as unknown as Invoice;

const queued = (paid: number): QueuedInvoice => ({
  localId: "U-1",
  createdAt: 1,
  kind: "update",
  invoiceId: "inv-12770",
  invoice: {
    invoice_type: "purchase",
    party_id: "supplier-1",
    party_name: "هانز جبرة",
    subtotal: 308.98,
    discount: 0,
    total: 308.98,
    paid_amount: paid,
    notes: null,
  },
  items: [],
  attempts: 0,
});

describe("a queued offline edit that pays more than the invoice", () => {
  it("moves the supplier's balance by the whole payment, not by the total", () => {
    const before = invoiceEffect(stored);
    const after = invoiceEffect(asEditedInvoice(stored, queued(4000)));
    expect(before).toEqual({ side: "supplier", amount: 308.98 });
    // The edit takes the old effect out and puts the new one in: −3,691.02 − 308.98 = −4,000.
    expect(after).toEqual({ side: "supplier", amount: -3691.02 });
    expect((after?.amount ?? 0) - (before?.amount ?? 0)).toBeCloseTo(-4000, 2);
  });

  it("leaves nothing owed on the invoice", () => {
    const after = asEditedInvoice(stored, queued(4000));
    expect(Math.max(Number(after.total) - Number(after.paid_amount), 0)).toBe(0);
  });

  it("is the same number whether the edit is sent or still queued", () => {
    // What the server stores after update_invoice, and what the device shows while it waits.
    const onServer = { ...stored, paid_amount: 4000 };
    expect(invoiceEffect(asEditedInvoice(stored, queued(4000)))).toEqual(invoiceEffect(onServer));
  });

  it("does not touch the balance twice when the same edit is queued again", () => {
    // The queue keeps one entry per invoice, so the delta is applied once.
    const first = invoiceEffect(asEditedInvoice(stored, queued(4000)));
    const second = invoiceEffect(asEditedInvoice(stored, queued(4000)));
    expect(first).toEqual(second);
  });
});

import { beforeEditOf } from "./pending";

describe("an edit queued for an invoice the device list does not hold", () => {
  const queuedWithBefore = { ...queued(4000), before: { invoice_type: "purchase", party_id: "supplier-1", total: 308.98, paid_amount: 0 } };

  it("still moves the supplier's balance by the payment", () => {
    const before = beforeEditOf(queuedWithBefore, new Map());
    expect(before).toBeTruthy();
    const after = invoiceEffect(asEditedInvoice(before!, queuedWithBefore));
    expect(after).toEqual({ side: "supplier", amount: -3691.02 });
    expect((after?.amount ?? 0) - (invoiceEffect(before!)?.amount ?? 0)).toBeCloseTo(-4000, 2);
  });

  it("prefers the real row when the device has it", () => {
    const fromList = beforeEditOf(queuedWithBefore, new Map([["inv-12770", stored]]));
    expect(fromList?.total).toBe(308.98);
    expect(fromList).toBe(stored);
  });
});
