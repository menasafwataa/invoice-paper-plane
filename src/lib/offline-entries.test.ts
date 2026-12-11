import { beforeEach, describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  INVOICE_ENTRY_LIMIT,
  offlineStorageKey,
  persistOfflineCache,
  readOfflineEntry,
  resetOfflineCacheForTests,
  serializeSnapshot,
  writeOfflineEntry,
} from "./offline-cache";
import { adoptSavedInvoice } from "./invoice-cache";
import type { Invoice } from "./types";

const USER = "u-entries";

const invoice = (id: string, paid: number, total = 1472): Invoice =>
  ({
    id,
    number: "CS-10662",
    invoice_type: "credit_sale",
    party_id: "p-1",
    party_name: "عميل",
    subtotal: total,
    discount: 0,
    total,
    paid_amount: paid,
    created_at: "2025-06-01T10:00:00.000Z",
    invoice_items: [{ product_id: null, product_name: "صنف", unit: "قطعة", qty: 1, price: total, total }],
  }) as unknown as Invoice;

const saved = () => JSON.parse(localStorage.getItem(offlineStorageKey(USER)) ?? "{}");

beforeEach(() => {
  localStorage.clear();
  resetOfflineCacheForTests();
});

describe("the row a save returns", () => {
  it("replaces the copy on the device at once, so the screen cannot show the older value", async () => {
    const id = "inv-1";
    // What the device holds after an edit was queued: the invoice as it was before the edit.
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ [`invoice:${id}`]: { data: invoice(id, 0), savedAt: 1 } } as never),
    );
    resetOfflineCacheForTests();
    const qc = new QueryClient();
    qc.setQueryData(["invoices"], [invoice(id, 0)]);

    // The edit reached the server and the server answered with the paid amount it now holds.
    await adoptSavedInvoice(qc, USER, invoice(id, 1072));

    const copy = await readOfflineEntry<Invoice>(`invoice:${id}`, USER);
    expect(copy?.paid_amount).toBe(1072);
    // The list the screens read is the same row: the balance line is read from it.
    expect((qc.getQueryData(["invoices"]) as Invoice[])[0]?.paid_amount).toBe(1072);
    expect(saved()[`invoice:${id}`].data.paid_amount).toBe(1072);
  });

  it("keeps the lines the invoice was saved with when the answer carries none", async () => {
    const id = "inv-2";
    const qc = new QueryClient();
    const lines = [{ product_id: null, product_name: "صنف", unit: "قطعة", qty: 2, price: 5, total: 10 }];
    const answered = { ...invoice(id, 10, 10) } as Record<string, unknown>;
    delete answered["invoice_items"];

    await adoptSavedInvoice(qc, USER, answered as unknown as Invoice, lines as never);

    const copy = await readOfflineEntry<Invoice>(`invoice:${id}`, USER);
    expect(copy?.invoice_items).toEqual(lines);
  });
});

describe("writing one entry", () => {
  it("leaves the rest of the copy alone", async () => {
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({
        products: { data: [{ id: "p" }], savedAt: 5 },
        payments: { data: [{ id: "pay" }], savedAt: 5 },
      } as never),
    );
    resetOfflineCacheForTests();

    await writeOfflineEntry(USER, "invoice:x", { data: invoice("x", 100), savedAt: 9 });

    expect(await readOfflineEntry("products", USER)).toEqual([{ id: "p" }]);
    expect(await readOfflineEntry("payments", USER)).toEqual([{ id: "pay" }]);
    expect(await readOfflineEntry<Invoice>("invoice:x", USER)).toMatchObject({ paid_amount: 100 });
  });
});

describe("a copy that grows with every invoice opened", () => {
  it("keeps the newest opened invoices and drops the oldest", async () => {
    const copy: Record<string, unknown> = {};
    for (let i = 0; i < INVOICE_ENTRY_LIMIT + 5; i++) {
      copy[`invoice:${i}`] = { data: invoice(String(i), i), savedAt: 1000 + i };
    }
    copy["products"] = { data: [{ id: "p" }], savedAt: 1 };
    localStorage.setItem(offlineStorageKey(USER), serializeSnapshot(copy as never));
    resetOfflineCacheForTests();

    const qc = new QueryClient();
    qc.setQueryData(["products"], [{ id: "p2" }]);
    const stop = persistOfflineCache(qc, USER);
    await new Promise((r) => setTimeout(r, 900));
    stop();

    const written = saved();
    const kept = Object.keys(written).filter((k) => k.startsWith("invoice:"));
    expect(kept).toHaveLength(INVOICE_ENTRY_LIMIT);
    // The five oldest went, the newest stayed.
    expect(kept).not.toContain("invoice:0");
    expect(kept).not.toContain("invoice:4");
    expect(kept).toContain(`invoice:${INVOICE_ENTRY_LIMIT + 4}`);
  });
});

describe("a copy too big to write here", () => {
  it("is not written to localStorage at all, instead of stalling the screen with the attempt", async () => {
    // About 1.4 MB: the size his account's copy reaches, against a 5 MB quota. The write is
    // synchronous on the main thread, so the attempt alone is a freeze.
    const big = Array.from({ length: 8000 }, (_, i) => ({
      id: `11111111-2222-3333-4444-${String(i).padStart(12, "0")}`,
      party_name: `عميل رقم ${i} للاختبار التجاري على الموبايل`,
      total: 1000 + i,
      paid_amount: 0,
      created_at: "2025-06-01T10:00:00.000Z",
    }));
    expect(serializeSnapshot({ invoices: { data: big, savedAt: 1 } } as never).length).toBeGreaterThan(1_100_000);
    const qc = new QueryClient();
    qc.setQueryData(["invoices"], big);
    const stop = persistOfflineCache(qc, USER);
    await new Promise((r) => setTimeout(r, 900));
    stop();

    expect(localStorage.getItem(offlineStorageKey(USER))).toBeNull();
  });
});
