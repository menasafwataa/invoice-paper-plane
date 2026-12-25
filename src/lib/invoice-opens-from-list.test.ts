import { beforeEach, describe, expect, it } from "vitest";
import { lastUserId, offlineStorageKey, readOfflineEntry, resetOfflineCacheForTests, serializeSnapshot } from "./offline-cache";
import { invoiceFromCachedList } from "./data";
import type { Invoice } from "./types";

/**
 * **الفاتورة اللي في القايمة لازم تتفتح** (٢٥ ديسمبر ٢٠٢٦، مراجع الورق على vc305).
 *
 * الفاتورة المسترجعة موجودة في قايمة الجهاز (`ocache-v2:invoices`) بس — مفيش مفتاح `invoice:<id>`
 * ليها. شاشة الفاتورة كانت تقرا المفتاح والمرآة، تلقى فاضي، وتقول «الفاتورة مش موجودة على الجهاز»
 * وهي ظاهرة في القايمة. المستند اللي بيتعرض لازم يتفتح.
 */
let USER = "u-list-open";

const row = (id: string): Invoice =>
  ({
    id,
    number: "00007",
    invoice_type: "cash_sale",
    party_id: null,
    party_name: null,
    subtotal: 200,
    discount: 0,
    total: 200,
    paid_amount: 200,
    notes: null,
    stock_applied: false,
    created_at: "2026-12-25T08:00:00Z",
    invoice_items: [{ id: "it1", name: "صنف", qty: 1, price: 200, total: 200 }],
  }) as unknown as Invoice;

beforeEach(() => {
  USER = `u-list-open-${Math.random().toString(36).slice(2, 10)}`;
  localStorage.clear();
  localStorage.setItem("ocache-v2:last", USER);
  resetOfflineCacheForTests();
});

describe("فاتورة في القايمة المحفوظة ومش في مفتاحها", () => {
  it("بتتفتح — ببنودها", async () => {
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ invoices: { data: [row("inv-7")], savedAt: 1 } } as never),
    );
    resetOfflineCacheForTests();
    expect(await lastUserId()).toBe(USER);
    expect((await readOfflineEntry<Invoice[]>("invoices", USER))?.length).toBe(1);
    const found = await invoiceFromCachedList("inv-7");
    expect(found?.id).toBe("inv-7");
    expect(found?.invoice_items).toHaveLength(1);
  });

  it("والمش موجودة بترجع فاضي — مش فاتورة غلط", async () => {
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ invoices: { data: [row("inv-7")], savedAt: 1 } } as never),
    );
    resetOfflineCacheForTests();
    expect(await invoiceFromCachedList("inv-999")).toBeUndefined();
  });
});
