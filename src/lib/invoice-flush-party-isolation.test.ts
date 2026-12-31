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

const readScreenList = async (): Promise<Array<Record<string, unknown>>> => {
  const { unionByFreshness } = await import("./data");
  const { readSavedEntryNamed } = await import("./offline-cache");
  const { scopeKey } = await import("./rep-scope");
  const names = ["invoices_saved", `invoices:${scopeKey()}`, "invoices", `invoices_full:${scopeKey()}`, "invoices_full"];
  const lists: Array<{ rows?: import("./types").Invoice[]; savedAt: number }> = [];
  for (const name of names) {
    const stamped = await readSavedEntryNamed<import("./types").Invoice[]>(USER, name).catch(() => undefined);
    const rows = Array.isArray(stamped?.data) ? stamped!.data : undefined;
    lists.push(rows ? { rows, savedAt: stamped?.savedAt ?? 0 } : { savedAt: stamped?.savedAt ?? 0 });
  }
  return unionByFreshness(lists) as unknown as Array<Record<string, unknown>>;
};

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

    /**
     * **القايمة اللي الشاشة بتقراها** (٣١ ديسمبر ٢٠٢٦): الحفظ بيكتب `invoices:<scope>` بس (قرار
     * ٢٨ ديسمبر)، والشاشة بتقرا اتحاد خمسة أسماء. التست كان بيعدّد التلاتة القديمة.
     */
    const rows = await readScreenList();
    expect(rows.some((r) => r["id"] === "i7")).toBe(true);
  });

  it("الصف ما بيتشالش من المستني لو ولا قايمة اتكتبت", async () => {
    const { rememberLocalInvoice, flushPendingLocalInvoices, pendingListRowCount } = await import("./invoice-cache");
    await rememberLocalInvoice(USER, inv());
    // مفيش قايمة بتتكتب: نلغي كل كتابة.
    /**
     * **الكتابة بقت متأكدة بالقراءة** (٢٨ ديسمبر ٢٠٢٦): الـflush بيكتب بـ`writeOfflineEntryVerified`
     * مش `writeOfflineEntry`، فسباي على التانية ما بقاش بيمنع أي كتابة. الحارس زي ما هو: لو ولا
     * قايمة اتكتبت، الصف يفضل مستني.
     */
    const oc = await import("./offline-cache");
    const spies = [
      vi.spyOn(oc, "writeOfflineEntry").mockRejectedValue(new Error("all refused")),
      vi.spyOn(oc, "writeOfflineEntryVerified").mockResolvedValue(false),
    ];
    await flushPendingLocalInvoices().catch(() => undefined);
    for (const spy of spies) spy.mockRestore();
    expect(pendingListRowCount(USER)).toBeGreaterThan(0);
  });
});
