import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { setLocalOnly } from "./local-only";
import { readWrites, writeOrQueue } from "./write-queue";
import { pendingAsProducts, mergePendingProducts } from "./pending";
import { readSavedEntryNamed, writeOfflineEntry, resetOfflineCacheForTests } from "./offline-cache";
import type { Product } from "./types";

const UID = "u-prod";
const base = { id: "p1", name: "كبدة صافي سورية", unit: "قطعة", qty: -27, sale_price: 100, cost_price: 45, min_qty: 0, code: null, unit2_name: null, unit2_factor: null, unit2_price: null, category_id: null } as unknown as Product;

const payload = (over: Partial<Product>) => ({ ...base, ...over }) as never;

beforeEach(async () => {
  localStorage.clear();
  await resetOfflineCacheForTests();
  setLocalOnly(true);
  localStorage.setItem("sb-test-auth-token", JSON.stringify({ user: { id: UID }, refresh_token: "r" }));
});

describe("شاشة الصنف: القيمة المكتوبة توصل للتخزين وبتتقري بعد إعادة الفتح", () => {
  it("حد الطلب: اكتب ← احفظ ← اقفل ← افتح ← اقرا", async () => {
    await writeOfflineEntry(UID, "products", { data: [base], savedAt: Date.now(), queryKey: ["products"] } as never);
    await writeOrQueue({ op: "product", args: { id: "p1", payload: payload({ min_qty: 12 }), qtyBefore: -27 } });

    const saved = await readSavedEntryNamed<Product[]>(UID, "products");
    const onDevice = Array.isArray(saved?.data) ? saved!.data : [];
    const afterReopen = mergePendingProducts(onDevice, pendingAsProducts(readWrites(UID)));
    const row = afterReopen.find((p) => p.id === "p1")!;
    expect(Number(row.min_qty)).toBe(12);
  });

  it("سعر البيع وسعر الشراء كمان", async () => {
    await writeOfflineEntry(UID, "products", { data: [base], savedAt: Date.now(), queryKey: ["products"] } as never);
    await writeOrQueue({ op: "product", args: { id: "p1", payload: payload({ sale_price: 150, cost_price: 60 }), qtyBefore: -27 } });
    const saved = await readSavedEntryNamed<Product[]>(UID, "products");
    const onDevice = Array.isArray(saved?.data) ? saved!.data : [];
    const row = mergePendingProducts(onDevice, pendingAsProducts(readWrites(UID))).find((p) => p.id === "p1")!;
    expect(Number(row.sale_price)).toBe(150);
    expect(Number(row.cost_price)).toBe(60);
  });

  it("الوحدة", async () => {
    await writeOfflineEntry(UID, "products", { data: [base], savedAt: Date.now(), queryKey: ["products"] } as never);
    await writeOrQueue({ op: "product", args: { id: "p1", payload: payload({ unit: "كرتونة" }), qtyBefore: -27 } });
    const saved = await readSavedEntryNamed<Product[]>(UID, "products");
    const onDevice = Array.isArray(saved?.data) ? saved!.data : [];
    const row = mergePendingProducts(onDevice, pendingAsProducts(readWrites(UID))).find((p) => p.id === "p1")!;
    expect(row.unit).toBe("كرتونة");
  });
});
