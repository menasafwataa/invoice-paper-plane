// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { setLocalOnly } from "./local-only";
import { purgeLegacyQueue } from "./queue-purge";
import { pendingCountQuantities } from "./local-ledger";
import { rememberLocalProductQtys } from "./local-products";
import { readSavedListLoose } from "./offline-cache";
import { readWrites } from "./write-queue";

/**
 * العيب اللي مينا شافه (٢١ ديسمبر ٢٠٢٦): صنف صفّره بالجرد رجع سالب بعد التحديث.
 * الجرد لازم يفضل على الجهاز: العدد اللي كتبه هو الرقم النهائي، وما يتشالش من الطابور،
 * ويغلب أي قائمة أصناف بتنزل من جديد.
 */
const UID = "u-zero";
const OWRITES = `owrites-v1:${UID}`;
const PRODUCTS = `products`;
const SERVER_QTY = 5;

const countWrite = { op: "stock_count", args: { id: "p1", qty: 0, base: SERVER_QTY, warehouseId: null }, qid: "W-p1", clientId: "c-p1", createdAt: 1, attempts: 0 };

async function seedDevice() {
  localStorage.setItem(OWRITES, JSON.stringify([countWrite]));
  const { writeOfflineEntry } = await import("./offline-cache");
  await writeOfflineEntry(UID, PRODUCTS as never, { data: [{ id: "p1", name: "صنف", qty: SERVER_QTY }], savedAt: 1, queryKey: ["products"] } as never);
}

beforeEach(async () => {
  localStorage.clear();
  setLocalOnly(true);
  localStorage.setItem("sb-zero-auth-token", JSON.stringify({ refresh_token: "r", user: { id: UID } }));
  await seedDevice();
});

describe("جرد بصفر يفضل صفر", () => {
  it("العدد المتعدّد بيتكتب على الجهاز والطابور محتفظ بيه", async () => {
    await rememberLocalProductQtys(UID, new Map([["p1", 0]]));
    const saved = await readSavedListLoose<{ id: string; qty: number }>(PRODUCTS as never);
    expect(saved?.find((p) => p.id === "p1")?.qty).toBe(0);
    expect(pendingCountQuantities(readWrites(UID)).get("p1")).toBe(0);
  });

  it("بعد ٣ فتحات وقفل: لسه صفر، والطابور ما اتمسحش", async () => {
    await rememberLocalProductQtys(UID, new Map([["p1", 0]]));
    for (let open = 0; open < 3; open += 1) {
      await purgeLegacyQueue(UID);
      const pending = pendingCountQuantities(readWrites(UID));
      const saved = await readSavedListLoose<{ id: string; qty: number }>(PRODUCTS as never);
      const shown = pending.get("p1") ?? saved?.find((p) => p.id === "p1")?.qty;
      expect(shown, `open ${open + 1}`).toBe(0);
    }
  });

  it("قايمة أصناف نزلت من جديد بالرقم القديم: الجرد المعلّق بيغلبها", async () => {
    await rememberLocalProductQtys(UID, new Map([["p1", 0]]));
    const { writeOfflineEntry } = await import("./offline-cache");
    await writeOfflineEntry(UID, PRODUCTS as never, { data: [{ id: "p1", name: "صنف", qty: SERVER_QTY }], savedAt: 2, queryKey: ["products"] } as never);
    const pending = pendingCountQuantities(readWrites(UID));
    expect(pending.get("p1")).toBe(0);
  });

  it("جرد برقم سالب يترفض بدل ما يتكتب", async () => {
    await expect(rememberLocalProductQtys(UID, new Map([["p1", -5]]))).rejects.toThrow();
    const saved = await readSavedListLoose<{ id: string; qty: number }>(PRODUCTS as never);
    expect(saved?.find((p) => p.id === "p1")?.qty).toBe(SERVER_QTY);
  });
});
