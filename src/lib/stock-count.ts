import type { QueryClient } from "@tanstack/react-query";
import { flushOfflineCache, isOfflineNow } from "@/lib/offline-cache";
import { isLocalOnly } from "@/lib/local-only";

/**
 * What happens to the products list right after a stocktake is accepted.
 *
 * Online the list is refetched, so the screen shows what the database now says. Offline there is
 * nothing to refetch: invalidating turned the list into a failed read, the device copy kept the
 * quantity from before the count, and the same phone showed 95 on the stock screen and 100 on the
 * products screen after a reload. With no connection the list is written to the device as it stands.
 */
export async function settleStocktake(qc: QueryClient, userId: string | null): Promise<"refetched" | "saved"> {
  if (!isOfflineNow() && !isLocalOnly()) {
    await qc.invalidateQueries({ queryKey: ["products"] });
    return "refetched";
  }
  if (userId) await flushOfflineCache(qc, userId);
  return "saved";
}
