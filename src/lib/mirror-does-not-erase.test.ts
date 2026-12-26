import { beforeEach, describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { flushOfflineCache, offlineStorageKey, readOfflineEntry, serializeSnapshot } from "./offline-cache";

/**
 * **النسخة ما بتمسحش اللي على الجهاز** (٢٦ ديسمبر ٢٠٢٦).
 *
 * مينا: «في سندات كانت بتتحفظ وتقول حفظ… وأرجع ألاقيها مش موجودة، فأنا كنت بعمل السند بمرة تانية».
 * و«فواتير بتتعدل ورس حفظ تتعدل، وبعد ما تطلع من البرنامج تلاقيها مش متعدلة».
 *
 * السبب: `writeSnapshotNow` بيعيد كتابة المرآة من **كاش الكويري**. لو الكاش لسه ما شافش السند أو
 * التعديل، كتابته بتمسح الصف الصح اللي على الجهاز. التلاتة تحت هي الحالات دي بالحرف.
 */
const USER = "u-mirror";

const ids = (rows: unknown): string[] =>
  (Array.isArray(rows) ? rows : []).map((r) => (r as { id?: string })?.id ?? "").filter(Boolean);

describe("the mirror never erases a device row", () => {
  beforeEach(() => localStorage.clear());

  it("a voucher stays after it is marked sent and the cached list does not have it yet", async () => {
    const savedAt = Date.now() - 60_000;
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ payments: { data: [{ id: "p1", amount: 900 }], savedAt, queryKey: ["payments"] } }),
    );
    localStorage.setItem(`payments-sync-v1:${USER}`, JSON.stringify({ p1: { sync: "sent", at: Date.now() } }));
    const qc = new QueryClient();
    // القايمة اللي في الكاش لسه ما شافت السند (قراءة قديمة).
    qc.setQueryData(["payments"], [{ id: "p2", amount: 100 }]);

    await flushOfflineCache(qc, USER);

    const rows = await readOfflineEntry<Array<{ id: string }>>("payments", USER);
    expect(ids(rows)).toContain("p1");
    expect(ids(rows)).toContain("p2");
  });

  it("an invoice edit survives a write from a cache copy that is older", async () => {
    const editedAt = Date.now() - 1_000;
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ "invoice:a": { data: { id: "a", total: 200 }, savedAt: editedAt } }),
    );
    const qc = new QueryClient();
    // نسخة الكاش من قبل التعديل، ووقتها أقدم من الصف اللي على الجهاز.
    qc.setQueryData(["invoice", "a"], { id: "a", total: 100 }, { updatedAt: editedAt - 120_000 });

    await flushOfflineCache(qc, USER);

    const doc = await readOfflineEntry<{ id: string; total: number }>("invoice:a", USER);
    expect(doc?.total).toBe(200);
  });

  it("keeps every document row it already had when the copy is written again", async () => {
    const snap: Record<string, { data: { id: string }; savedAt: number }> = {};
    for (let i = 0; i < 300; i += 1) snap[`invoice:${i}`] = { data: { id: String(i) }, savedAt: Date.now() - i * 1_000 };
    localStorage.setItem(offlineStorageKey(USER), serializeSnapshot(snap));
    const qc = new QueryClient();

    await flushOfflineCache(qc, USER);

    for (const i of [0, 1, 150, 299]) {
      const doc = await readOfflineEntry<{ id: string }>(`invoice:${i}`, USER);
      expect(doc?.id).toBe(String(i));
    }
  });
});
