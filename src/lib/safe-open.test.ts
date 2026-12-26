import { beforeEach, describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { hydrateOfflineCache, isNotLoaded, offlineStorageKey, serializeSnapshot } from "./offline-cache";

/**
 * **البداية الآمنة** (٢٦ ديسمبر ٢٠٢٦): أول رسم ما يفكّش النسخة كلها.
 *
 * البرنامج كان بيقف على «لسه بنجهّز الشاشة» لأن فك ١٤+ ميجا JSON بيحصل على نفس الـthread قبل أول
 * رسم. القاعدة: أول رسم بياخد قدر محدود والقايمة المقطوعة **ما تعرضش رقم كأنه كامل**، والباقي
 * بيتحمّل بعد الرسم.
 */
const USER = "u-safe";
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `i-${i}`, total: 10 }));

describe("safe open", () => {
  beforeEach(() => localStorage.clear());

  it("hydrates a capped slice of the invoice list and marks it not complete", async () => {
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ invoices: { data: rows(3000), savedAt: Date.now() - 60_000, queryKey: ["invoices"] } }),
    );
    const qc = new QueryClient();
    await hydrateOfflineCache(qc, USER);
    const hydrated = qc.getQueryData<unknown[]>(["invoices"]);
    expect(hydrated?.length).toBe(500);
    // الرقم مش كامل ⇒ الشاشة تقول «لسه» ما تقولش صفر ولا إجمالي ناقص.
    expect(isNotLoaded("invoices")).toBe(true);
  });

  it("fills the rest after the first paint and clears the mark", async () => {
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ invoices: { data: rows(3000), savedAt: Date.now() - 60_000, queryKey: ["invoices"] } }),
    );
    const qc = new QueryClient();
    await hydrateOfflineCache(qc, USER);
    // الباقي بيتحمّل بعد الرسم (مؤقت صفري): بنستنى دورة.
    await new Promise((r) => setTimeout(r, 50));
    const full = qc.getQueryData<unknown[]>(["invoices"]);
    expect(full?.length).toBe(3000);
    expect(isNotLoaded("invoices")).toBe(false);
  });

  it("small lists are not capped", async () => {
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ products: { data: rows(40), savedAt: Date.now() - 60_000, queryKey: ["products"] } }),
    );
    const qc = new QueryClient();
    await hydrateOfflineCache(qc, USER);
    expect(qc.getQueryData<unknown[]>(["products"])?.length).toBe(40);
    expect(isNotLoaded("products")).toBe(false);
  });
});
