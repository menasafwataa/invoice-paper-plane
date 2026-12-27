// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Invoice } from "./types";

/**
 * **دورة فاشلة ما تقفلش كتابة القوايم لباقي الجلسة** (٢٧ ديسمبر ٢٠٢٦، مخزن مينا):
 * `invoices_full:owner` و`invoices_recent:owner` واقفين على ٠١:٢٥، و`invoices:owner` على ٠٢:١٤.
 *
 * `listFlushRunning` كان بيترجع `false` في آخر `flushOnce` بلا `finally`؛ استثناء واحد في نص الدورة
 * بيسيبه `true`، و`scheduleListFlush` بتبدأ بـ`if (listFlushTimer !== null || listFlushRunning) return;`
 * — فكل حفظ بعد كده ما بيجدولش كتابة، والمرايا القديمة تفضل قديمة.
 */
let failParty = true;

vi.mock("@/lib/auth-session", () => ({ storedUserId: () => "u-flag" }));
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
      if (failParty && String(name).startsWith("party_invoices:")) throw new Error("party list refused");
      return actual.writeOfflineEntry(userId, name, entry, opts);
    },
  };
});

const USER = "u-flag";

const inv = (id: string) =>
  ({
    id,
    number: `L-CR-${id}`,
    company_id: "co",
    party_id: "c1",
    party_name: "عميل",
    invoice_type: "credit_sale",
    discount: 0,
    paid_amount: 0,
    total: 100,
    created_at: "2026-12-12T10:00:00Z",
    invoice_items: [{ id: `l-${id}`, product_id: "p1", qty: 1, price: 100 }],
  }) as unknown as Invoice;

const tick = () => new Promise((r) => setTimeout(r, 60));

const readList = async (name: string): Promise<Array<Record<string, unknown>>> => {
  const { readOfflineEntry } = await import("./offline-cache");
  const rows = await readOfflineEntry<Array<Record<string, unknown>>>(name, USER);
  return Array.isArray(rows) ? rows : [];
};

describe("علم كتابة القوايم بيرجع بعد الفشل", () => {
  beforeEach(() => {
    localStorage.clear();
    failParty = true;
    vi.resetModules();
  });

  /** قايمة الطرف لازم تكون موجودة قبل الحفظ، وإلا الكتابة عليها ما بتتنادىش أصلًا. */
  const seedPartyList = async () => {
    const oc = await import("./offline-cache");
    failParty = false;
    await oc.writeOfflineEntry(USER, "party_invoices:c1", {
      data: [{ id: "old", total: 10 }],
      savedAt: Date.now() - 60_000,
      queryKey: ["party_invoices", "c1"],
    } as never);
    failParty = true;
  };

  it("بعد دورة رمت، العلم مش عالق", async () => {
    const mod = await import("./invoice-cache");
    await seedPartyList();
    await mod.rememberLocalInvoice(USER, inv("i1"));
    await tick();
    expect(mod.listFlushState().running).toBe(false);
  });

  it("الحفظ اللي بعد الدورة الفاشلة بيتكتب في القوايم", async () => {
    const mod = await import("./invoice-cache");
    await seedPartyList();
    await mod.rememberLocalInvoice(USER, inv("i1"));
    await tick();
    failParty = false;
    await mod.rememberLocalInvoice(USER, inv("i2"));
    await tick();
    const rows = await readList("invoices_full:owner");
    expect(rows.some((r) => r["id"] === "i2")).toBe(true);
  });
});
