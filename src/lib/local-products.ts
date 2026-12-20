import { readSavedEntryNamed, writeOfflineEntryOnly } from "./offline-cache";
import type { Product } from "./types";

export const PRODUCTS_ENTRY = "products";

export async function rememberLocalProductQty(userId: string, productId: string, qty: number): Promise<void> {
  if (!userId || !productId) throw new Error("no signed-in user: the counted quantity is not on the device");
  const entry = await readSavedEntryNamed<Product[]>(userId, PRODUCTS_ENTRY);
  const rows = entry?.data;
  if (!Array.isArray(rows)) throw new Error("the products list is not on the device: the counted quantity is not saved");
  let touched = false;
  const next = rows.map((p) => {
    if (p.id !== productId) return p;
    touched = true;
    return { ...p, qty };
  });
  if (!touched) throw new Error("the counted product is not in the device list");
  await writeOfflineEntryOnly(userId, PRODUCTS_ENTRY, {
    data: next,
    savedAt: Date.now(),
    queryKey: ["products"],
  } as never);
  const check = await readSavedEntryNamed<Product[]>(userId, PRODUCTS_ENTRY);
  const saved = Array.isArray(check?.data) ? check!.data.find((p) => p.id === productId) : undefined;
  if (!saved || Number(saved.qty) !== Number(qty)) {
    throw new Error("the counted quantity did not read back from the device");
  }
}
