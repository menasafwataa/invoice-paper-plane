import { beforeEach, describe, expect, it } from "vitest";
import {
  clearServedForWritten,
  offlineLastUserStorageKey,
  offlineStorageKey,
  resetServedCopies,
  serializeSnapshot,
  servedCopiesSnapshot,
  withOfflineFallback,
} from "./offline-cache";
import { copiesOnScreen } from "./offline-status";

/**
 * The strip that says «الأرقام من نسخة محفوظة» has to be right in both directions: it must appear
 * when the figures on screen really are an old copy, and it must go when the screen is showing
 * what the phone just wrote or what the server just answered.
 */
let USER = "u-strip";
const offline = (on: boolean) => Object.defineProperty(navigator, "onLine", { value: on, configurable: true });

async function servedFromCopy(...keys: string[]) {
  const snap: Record<string, unknown> = {};
  for (const key of keys) snap[key] = { data: [], savedAt: 1_700_000_000_000 };
  localStorage.setItem(offlineStorageKey(USER), serializeSnapshot(snap as never));
  localStorage.setItem(offlineLastUserStorageKey(), USER);
  offline(false);
  for (const key of keys) {
    await withOfflineFallback(key as never, async () => {
      throw new Error("no network");
    }, [] as never);
  }
  offline(true);
}

describe("the device-copy strip", () => {
  let n = 0;
  beforeEach(() => {
    n++;
    USER = `u-strip-${n}`;
    localStorage.clear();
    resetServedCopies();
    offline(true);
  });

  it("goes away for a list this phone has just written a movement into", async () => {
    await servedFromCopy("payments");
    expect(servedCopiesSnapshot().map((c) => c.key)).toContain("payments");
    // A voucher lands: the copy now holds it, so it is not the copy from before it.
    clearServedForWritten(["payments", "party_payments:p1"]);
    expect(servedCopiesSnapshot().map((c) => c.key)).not.toContain("payments");
  });

  it("stays for a list that is still an old copy", async () => {
    await servedFromCopy("payments", "invoices");
    clearServedForWritten(["payments"]);
    expect(servedCopiesSnapshot().map((c) => c.key)).toEqual(["invoices"]);
  });

  it("speaks only about the lists the screen in front of him is showing", async () => {
    await servedFromCopy("products", "invoices");
    const copies = servedCopiesSnapshot();
    // The statement shows invoices and payments, not the price list.
    expect(copiesOnScreen(copies, ["invoices", "payments"]).map((c) => c.key)).toEqual(["invoices"]);
    // A screen that declares nothing keeps the whole picture, exactly as before.
    expect(copiesOnScreen(copies, []).map((c) => c.key).sort()).toEqual(["invoices", "products"]);
  });
});
