import { describe, expect, it } from "vitest";
import { backupTableLabel, inspectBackup } from "./backup";

describe("reading a backup file on the phone", () => {
  it("counts every table and reads the date, with nothing asked of the server", () => {
    const info = inspectBackup({
      products: [{ id: 1 }, { id: 2 }],
      invoices: [{ id: 1 }],
      _meta: { exported_at: "2026-12-01T10:00:00.000Z", version: 4, complete: true },
    });
    expect(info.tables).toEqual([
      { table: "products", rows: 2 },
      { table: "invoices", rows: 1 },
    ]);
    expect(info.totalRows).toBe(3);
    expect(info.exportedAt).toBe("2026-12-01T10:00:00.000Z");
    expect(info.version).toBe(4);
    expect(info.complete).toBe(true);
    expect(info.warning).toBeNull();
  });

  it("says when the copy was taken without a connection", () => {
    const info = inspectBackup({
      products: [{ id: 1 }],
      _meta: { version: 4, complete: false, missing: ["invoices"], device: ["customers"] },
    });
    expect(info.complete).toBe(false);
    expect(info.warning).toContain("ناقصة");
    // الأسماء بقت بالعربي على الشاشة (`backupTableLabel`) — التحذير لازم يسمّي الناقص زي ما مينا يقراه.
    expect(info.warning).toContain("الفواتير");
  });

  it("never invents a date or a completeness the file does not carry", () => {
    const info = inspectBackup({ products: [{ id: 1 }] });
    expect(info.exportedAt).toBeNull();
    expect(info.complete).toBeNull();
    expect(info.version).toBeNull();
  });

  it("names a known table in Arabic and leaves an unknown one as it is", () => {
    expect(backupTableLabel("invoice_items")).toBe("بنود الفواتير");
    expect(backupTableLabel("something_new")).toBe("something_new");
  });
});
