import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Mena converted an order to an invoice with no signal. The conversion worked, and then the screen
 * that opens the invoice said «الصفحة دي محتاجة نت» — an invoice made a second earlier, refusing to
 * open. The save refreshed the lists and left the invoice itself off the device.
 */
const SAVE = readFileSync("src/routes/_authenticated/new-invoice.tsx", "utf8");
const DATA = readFileSync("src/lib/data.ts", "utf8");

describe("an invoice just saved on the phone opens on the phone", () => {
  it("puts the saved invoice into the key the invoice screen reads", () => {
    expect(SAVE).toContain('qc.setQueryData(["invoice", inv.id]');
  });

  it("puts its lines with it, so the paper is never a total with no items", () => {
    const seed = SAVE.slice(SAVE.indexOf('qc.setQueryData(["invoice", inv.id]'));
    expect(seed.slice(0, 200)).toContain("invoice_items: savedLines");
    expect(SAVE).toContain("const savedLines = items.map((it) => ({");
  });

  it("does it before the screen moves to the invoice", () => {
    const seeded = SAVE.indexOf('qc.setQueryData(["invoice", inv.id]');
    const moved = SAVE.indexOf('navigate({ to: "/invoice/$id", params: { id: inv.id }, replace: true });');
    expect(seeded).toBeGreaterThan(0);
    expect(moved).toBeGreaterThan(seeded);
  });

  it("treats a failed request as being offline, so the invoice's own notice is shown", () => {
    expect(DATA).toContain("if (isOfflineNow() || isNetworkFailure(e)) throw await notHere();");
  });
});
