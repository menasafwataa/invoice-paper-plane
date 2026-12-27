// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Invoice } from "./types";

/**
 * **قايمة طرف واحدة ما توقفش قوايم الفواتير** (٢٧ ديسمبر ٢٠٢٦، قياس مخزن مينا):
 *
 * `invoices_full:owner` واقف على ٠١:٢٥ (١٠٬٦٧٢ صف) و`invoices:owner` على ٠٢:١٤ (١٠٬٦٧٦) — يعني
 * دورة الكتابة ما وصلتش للقوايم من ساعة. كتابة قايمة الطرف في `flushOnce` كانت بلا حماية: استثناء
 * واحد بيوقف الدورة كلها، والصفوف تفضل مستنية، وكل دورة تفشل من نفس المكان.
 */
vi.mock("@/lib/auth-session", () => ({ storedUserId: () => "u-party" }));
vi.mock("@/lib/rep-scope", () => ({ roleOnDevice: () => "owner", scopeKey: () => "owner" }));
vi.mock("./offline-cache", async (orig) => {
  const actual = await orig<typeof import("./offline-cache")>();
  return {
    ...actual,
    writeOfflineEntry: async (
      userId: string,
      name: string,
      entry: Parameters<typeof actual.writeOfflineEntry>[2],
      opts?: { allowShrink?: boolean },
    ) => {
      if (String(name).startsWith("party_invoices:")) throw new Error("party list refused");
      return actual.writeOfflineEntry(userId, name, entry, opts);
    },
  };
});

const USER = "u-party";

const inv = () =>
  ({
    id: "i7",
    number: "L-CR-00007",
    company_id: "co",
    party_id: "c1",
    party_name: "عميل",
    invoice_type: "credit_sale",
    discount: 0,
    paid_amount: 0,
    total: 250,
    created_at: "2026-12-11T10:00:00Z",
    invoice_items: [{ id: "l1", product_id: "p1", qty: 1, price: 250 }],
  }) as unknown as Invoice;

const readList = async (name: string): Promise<Array<Record<string, unknown>>> => {
  const { readOfflineEntry } = await import("./offline-cache");
  const rows = await readOfflineEntry<Array<Record<string, unknown>>>(name, USER);
  return Array.isArray(rows) ? rows : [];
};

describe("فشل قايمة طرف ما بيمنعش قوايم الفواتير", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it("القوايم التلاتة بتتكتب حتى لو قايمة الطرف رمت", async () => {
    const { rememberLocalInvoice, flushPendingLocalInvoices } = await import("./invoice-cache");
    await rememberLocalInvoice(USER, inv());
    await flushPendingLocalInvoices().catch(() => undefined);

    for (const name of ["invoices_full:owner", "invoices:owner", "invoices_recent:owner"]) {
      const rows = await readList(name);
      expect(rows.some((r) => r["id"] === "i7"), name).toBe(true);
    }
  });

  it("الصف ما بيتشالش من المستني لو ولا قايمة اتكتبت", async () => {
    const { rememberLocalInvoice, flushPendingLocalInvoices, pendingListRowCount } = await import("./invoice-cache");
    await rememberLocalInvoice(USER, inv());
    // مفيش قايمة بتتكتب: نلغي كل كتابة.
    const oc = await import("./offline-cache");
    const spy = vi.spyOn(oc, "writeOfflineEntry").mockRejectedValue(new Error("all refused"));
    await flushPendingLocalInvoices().catch(() => undefined);
    spy.mockRestore();
    expect(pendingListRowCount(USER)).toBeGreaterThan(0);
  });
});
