import { beforeEach, describe, expect, it } from "vitest";
import { writeOfflineEntry } from "./offline-cache";
import { mergeMoneyRows } from "./restore-local";

/**
 * **الاسترجاع دمج، مش استبدال** (٢٦ ديسمبر ٢٠٢٦، قرار مينا).
 *
 * استرجاع نسخة أقدم كان بيمسح كل اللي اتعمل بعدها. التلاتة تحت بتثبت القاعدة: اللي على الجهاز
 * بيفضل، والملف بيضيف الجديد، والأحدث في الاتنين بيكسب.
 */
const USER = "u-restore";

describe("restore merges money tables", () => {
  beforeEach(() => localStorage.clear());

  it("keeps a row that is on the device and not in the file", async () => {
    await writeOfflineEntry(USER, "invoices", {
      data: [{ id: "i1", total: 100, updated_at: "2026-12-26T10:00:00Z" }],
      savedAt: Date.now(),
    });
    const out = await mergeMoneyRows(USER, "invoices", [{ id: "i2", total: 50, updated_at: "2026-12-25T10:00:00Z" }]);
    expect(out.rows.map((r) => (r as { id: string }).id).sort()).toEqual(["i1", "i2"]);
    expect(out.added).toBe(1);
    expect(out.kept).toBe(0);
  });

  it("the newer row wins, whichever side it came from", async () => {
    await writeOfflineEntry(USER, "payments", {
      data: [{ id: "p1", amount: 900, updated_at: "2026-12-26T12:00:00Z" }],
      savedAt: Date.now(),
    });
    const out = await mergeMoneyRows(USER, "payments", [
      // أقدم من اللي على الجهاز ⇒ الجهاز يكسب
      { id: "p1", amount: 100, updated_at: "2026-12-26T09:00:00Z" },
    ]);
    expect((out.rows[0] as { amount: number }).amount).toBe(900);
    expect(out.kept).toBe(1);
    expect(out.updated).toBe(0);
  });

  it("a file row with no timestamp never replaces the device row", async () => {
    await writeOfflineEntry(USER, "parties", {
      data: [{ id: "c1", opening_balance: 400, updated_at: "2026-12-26T12:00:00Z" }],
      savedAt: Date.now(),
    });
    const out = await mergeMoneyRows(USER, "parties", [{ id: "c1", opening_balance: 0 }]);
    expect((out.rows[0] as { opening_balance: number }).opening_balance).toBe(400);
    expect(out.kept).toBe(1);
  });
});
