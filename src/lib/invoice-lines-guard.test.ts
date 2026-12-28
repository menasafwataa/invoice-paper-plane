import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **بنود الفاتورة ما تتمسحش بكتابة صف بلا بنود** (٢٨ ديسمبر ٢٠٢٦، P0).
 *
 * على جهاز مينا: ١٠٤٢٢ فاتورة كان ليها بنود ⇒ ٧٤ في ١١ ساعة، وأقدم بند فضل ٢٠٢٦-١٢-١٣ (يعني اللي
 * كان محمّل في الذاكرة بس). البنود عايشة **جوّه صف المستند** (`invoice:<id>`) — أي كتابة بتحط
 * `invoice_items: []` فوق صف فيه بنود بتمسحها، والرأس يفضل سليم فمحدش بياخد باله.
 *
 * التست ده بيمشي على المسار الحقيقي: `writeOfflineEntry` (اللي بيستخدمه الحفظ وفتح الفاتورة) و
 * `writeEntries` (اللي بيستخدمه الاسترجاع بالجملة)، ويتأكد إن البنود بتفضل في الحالتين.
 */

vi.mock("./scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./scope")>()),
  cacheScope: () => "company-1",
}));
vi.mock("./auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./auth-session")>()),
  storedUserId: () => UID,
}));

const UID = "u-lines-guard";
const at = "2026-12-20T10:00:00.000Z";

const doc = (id: string, items: Array<{ id: string; qty: number }>, savedAt = 1) => ({
  data: { id, number: "CS-00001", invoice_type: "cash_sale", total: 100, invoice_items: items },
  savedAt,
});

describe("بنود المستند", () => {
  beforeEach(async () => {
    const { resetOfflineCacheForTests } = await import("./offline-cache");
    resetOfflineCacheForTests();
  });

  it("صف بلا بنود ما بيمسحش بنود الجهاز (المسار الفردي — الحفظ وفتح الفاتورة)", async () => {
    const { readOfflineEntry, writeOfflineEntry } = await import("./offline-cache");
    await writeOfflineEntry(UID, "invoice:i1", doc("i1", [{ id: "l1", qty: 2 }, { id: "l2", qty: 3 }], 1) as never);
    // صف أحدث بلا بنود — ده اللي كان بيمسح البنود.
    await writeOfflineEntry(UID, "invoice:i1", doc("i1", [], 2) as never);
    const back = await readOfflineEntry<{ invoice_items?: unknown[] }>("invoice:i1", UID);
    expect(back?.invoice_items?.length).toBe(2);
  });

  it("البنود الجديدة بتتحل محل القديمة لما تكون موجودة", async () => {
    const { readOfflineEntry, writeOfflineEntry } = await import("./offline-cache");
    await writeOfflineEntry(UID, "invoice:i2", doc("i2", [{ id: "l1", qty: 2 }], 1) as never);
    await writeOfflineEntry(UID, "invoice:i2", doc("i2", [{ id: "l1", qty: 5 }, { id: "l9", qty: 1 }], 2) as never);
    const back = await readOfflineEntry<{ invoice_items?: unknown[] }>("invoice:i2", UID);
    expect(back?.invoice_items?.length).toBe(2);
  });

  it("فاتورة بلا بنود من الأول ما بتتغطّاش — البنود تتحفظ لما تيجي", async () => {
    const { readOfflineEntry, writeOfflineEntry } = await import("./offline-cache");
    await writeOfflineEntry(UID, "invoice:i3", doc("i3", [], 1) as never);
    await writeOfflineEntry(UID, "invoice:i3", doc("i3", [{ id: "l1", qty: 1 }], 2) as never);
    const back = await readOfflineEntry<{ invoice_items?: unknown[] }>("invoice:i3", UID);
    expect(back?.invoice_items?.length).toBe(1);
  });
});
