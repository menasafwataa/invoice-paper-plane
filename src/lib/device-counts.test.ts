import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { resetOfflineCacheForTests, writeOfflineEntry } from "./offline-cache";
import { deviceCounts, deviceCountsLine } from "./device-counts";

const UID = "u-counts";
const entry = (data: unknown) => ({ data, savedAt: Date.now(), queryKey: ["x"] });

beforeEach(async () => {
  localStorage.clear();
  await resetOfflineCacheForTests();
});

describe("عدّ الجهاز: أعداد المستندات ومجاميع الأرصدة", () => {
  it("بيعد الفواتير والسندات والبنود والعملاء والموردين", async () => {
    await writeOfflineEntry(UID, "invoices", entry([
      { id: "i1", party_id: "c1", party_type: "customer", invoice_type: "credit_sale", total: 300, paid_amount: 100, created_at: "2026-12-20T10:00:00Z" },
    ]) as never);
    await writeOfflineEntry(UID, "payments", entry([
      { id: "p1", party_id: "c1", party_type: "customer", direction: "in", amount: 50, created_at: "2026-12-20T11:00:00Z" },
    ]) as never);
    await writeOfflineEntry(UID, "invoice_items", entry([{ id: "l1", invoice_id: "i1" }]) as never);
    await writeOfflineEntry(UID, "customers", entry([{ id: "c1", name: "عميل" }]) as never);
    await writeOfflineEntry(UID, "suppliers", entry([{ id: "s1", name: "مورد" }]) as never);

    const c = await deviceCounts(UID);
    expect(c.invoices).toBe(1);
    expect(c.payments).toBe(1);
    expect(c.invoice_items).toBe(1);
    expect(c.customers).toBe(1);
    expect(c.suppliers).toBe(1);
    expect(c.customerBalance).toBe(150);
    expect(c.invoiceTotal).toBe(300);
    expect(c.paymentTotal).toBe(50);
    expect(deviceCountsLine(c)).toContain("مجموع أرصدة العملاء 150");
  });

  it("جهاز فاضي: أصفار، مش أرقام مخترعة", async () => {
    const c = await deviceCounts("u-counts-empty");
    expect(c.invoices).toBe(0);
    expect(c.customerBalance).toBe(0);
  });
});
