import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **اختبار تكامل على مخزن جهاز محاكى** (٢٧ ديسمبر ٢٠٢٦): مش الوحدة المعزولة — نفس الدوال اللي
 * الشاشة بتناديها، على مخزن فيه ١٠٬٨٠٥ مستند:
 * حفظ فاتورة ⇒ صف في الفهرس ⇒ الشاشة تقرا مستندات الطرف بس · حذف ⇒ الصف يختفي · استرجاع نسخة
 * احتياطية (الفهرس اتمسح) ⇒ يتعاد بناؤه.
 */
const store = new Map<string, unknown>();

vi.mock("./offline-cache", () => ({
  readSavedEntryNamed: async (uid: string, name: string) => {
    const key = `${uid}|${name}`;
    if (!store.has(key)) return undefined;
    return { data: store.get(key), savedAt: 1 };
  },
  writeOfflineEntryOnly: async (uid: string, name: string, data: unknown) => {
    store.set(`${uid}|${name}`, data);
  },
  readOfflineEntry: async (key: string, uid: string) => store.get(`${uid}|${key}`),
  readInvoiceDocuments: async (uid: string) => {
    const out: unknown[] = [];
    for (const [k, v] of store) if (k.startsWith(`${uid}|invoice:`)) out.push(v);
    return out;
  },
  readEntriesWithPrefix: async (uid: string, prefix: string) => {
    const out: unknown[] = [];
    for (const [k, v] of store) if (k.startsWith(`${uid}|${prefix}`)) out.push(v);
    return out;
  },
}));

const UID = "u1";
const PARTY = "p1";
const TOTAL = 10_805;

function seed() {
  store.clear();
  /**
   * **رؤوس الفواتير كمان** (٣٠ ديسمبر ٢٠٢٦): من ٢٧ ديسمبر الفهرس بيتبني من قايمة الرؤوس
   * (`readOfflineEntry("invoices")`) مش من المستندات — كل مستند لوحده (١٠٬٨٣٠ مستند + ٣٢٬٥٠٠ سطر
   * كانوا بيرفعوا الـheap من ١٠٠ لـ٣١٠ ميجا). التست كان بيبذر المستندات بس، فالفهرس بيتبني فاضي.
   */
  const headers: Array<Record<string, unknown>> = [];
  for (let i = 0; i < TOTAL; i += 1) {
    headers.push({ id: `inv-${i}`, party_id: i < 50 ? PARTY : `p-${i % 40}`, created_at: "2026-12-01T10:00:00.000Z" });
    store.set(`${UID}|invoice:inv-${i}`, {
      id: `inv-${i}`,
      party_id: i < 50 ? PARTY : `p-${i % 40}`,
      invoice_type: "credit_sale",
      total: 100 + i,
      paid_amount: 0,
      created_at: "2026-12-01T10:00:00.000Z",
    });
  }
  store.set(`${UID}|invoices`, headers);
}

/** نفس اللي الشاشة بتعمله: قراية فواتير الطرف من الفهرس وعدّ المستندات المقروءة. */
async function screenRead(partyId: string) {
  const { partyInvoicesFromIndex, devicePartyIndexIo } = await import("./party-index");
  const io = devicePartyIndexIo(UID);
  let docReads = 0;
  const counting = {
    ...io,
    readDoc: async (id: string) => {
      docReads += 1;
      return io.readDoc(id);
    },
  };
  const out = await partyInvoicesFromIndex<{ id?: string | null }>(partyId, counting);
  return { ...out, docReads };
}

describe("فهرس الطرف على مخزن محاكى", () => {
  beforeEach(() => {
    seed();
  });

  it("أول فتح يبني الفهرس مرة واحدة، والتاني يقرا مستندات الطرف بس", async () => {
    const first = await screenRead(PARTY);
    expect(first.rebuilt).toBe(true);
    expect(first.reason).toBe("no-index");
    expect(first.invoices).toHaveLength(50);

    const second = await screenRead(PARTY);
    expect(second.rebuilt).toBe(false);
    expect(second.docReads).toBe(50);
    expect(second.invoices).toHaveLength(50);
  });

  it("حفظ فاتورة جديدة: صفها يدخل الفهرس والشاشة تشوفها", async () => {
    await screenRead(PARTY); // يبني الفهرس
    const { indexRememberInvoice } = await import("./party-index");
    await indexRememberInvoice(UID, { id: "inv-new", party_id: PARTY, created_at: "2026-12-27T00:00:00.000Z" });
    store.set(`${UID}|invoice:inv-new`, { id: "inv-new", party_id: PARTY, invoice_type: "cash_sale", total: 500, paid_amount: 500, created_at: "2026-12-27T00:00:00.000Z" });

    const after = await screenRead(PARTY);
    expect(after.invoices.map((i) => i.id)).toContain("inv-new");
    expect(after.invoices).toHaveLength(51);
    expect(after.docReads).toBe(51);
  });

  it("حذف فاتورة: صفها يختفي من الفهرس", async () => {
    await screenRead(PARTY);
    const { indexForgetInvoice, readStoredPartyIndex } = await import("./party-index");
    await indexForgetInvoice(UID, "inv-3");
    const index = await readStoredPartyIndex(UID);
    expect(index?.rows.some((r) => r.invoice_id === "inv-3")).toBe(false);
    store.delete(`${UID}|invoice:inv-3`);
    const after = await screenRead(PARTY);
    expect(after.invoices.map((i) => i.id)).not.toContain("inv-3");
    expect(after.invoices).toHaveLength(49);
  });

  it("استرجاع نسخة احتياطية (الفهرس اتمسح): يتعاد بناؤه مرة واحدة", async () => {
    await screenRead(PARTY);
    store.delete(`${UID}|party-index`);
    const again = await screenRead(PARTY);
    expect(again.rebuilt).toBe(true);
    expect(again.reason).toBe("no-index");
    expect(again.invoices).toHaveLength(50);
  });
});
