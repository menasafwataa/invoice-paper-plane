// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Invoice } from "./types";

/**
 * **بعد الحفظ، المرايا الأربعة بتتحدّث** (٢٧ ديسمبر ٢٠٢٦، قياس المراجع على مخزن مينا):
 *
 * `invoices` و`invoices:owner` = ١٠٬٦٧٦ صف · L-CR-00009 = ٤٠٠ · آخر كتابة ٠٢:١٤
 * `invoices_full:owner` = ١٠٬٦٧٢ · نفس الفاتورة = ٣٠٠ · آخر كتابة ٠١:٢٥
 * `invoices_recent:owner` = ٩ صفوف · ٣٠٠ · ٠١:٢٥
 *
 * صفحة الفاتورة كانت بتقرا من الأقدم، فبتقول «الرصيد مش ظاهر». التست ده بيثبت إن الحفظ بيكتب
 * التلاتة (`invoices_full` · `invoices` · `invoices_recent`) بنفس الصفوف، وإن نفس الفاتورة
 * (بعددها الجديد) موجودة في كل واحدة.
 */
vi.mock("@/lib/auth-session", () => ({ storedUserId: () => "u-mirror-4" }));
vi.mock("@/lib/rep-scope", () => ({ roleOnDevice: () => "owner", scopeKey: () => "owner" }));

const USER = "u-mirror-4";

const inv = (o: Record<string, unknown> = {}) =>
  ({
    id: "i9",
    number: "L-CR-00009",
    company_id: "co",
    party_id: "c1",
    party_name: "عميل",
    invoice_type: "credit_sale",
    discount: 0,
    paid_amount: 0,
    total: 400,
    created_at: "2026-12-10T10:00:00Z",
    invoice_items: [{ id: "l1", product_id: "p1", qty: 1, price: 400 }],
    ...o,
  }) as unknown as Invoice;

const readList = async (name: string): Promise<Array<Record<string, unknown>>> => {
  const { readOfflineEntry } = await import("./offline-cache");
  const rows = await readOfflineEntry<Array<Record<string, unknown>>>(name, USER);
  return Array.isArray(rows) ? rows : [];
};

/**
 * **القايمة اللي الشاشة بتقراها فعلًا** (٣١ ديسمبر ٢٠٢٦): بعد قرار «قايمة واحدة في الحفظ، مش تلاتة»
 * (٢٨ ديسمبر، `invoice-cache.ts:960-975`) الحفظ بيكتب `invoices:<scope>` بس، والشاشة بتقرا اتحاد
 * خمسة أسماء (`data.ts` → `invoicesForScreen`). التست كان بيعدّد التلاتة القديمة، فبقى يقول «الصف
 * مش موجود» وهو موجود في الاسم الصح. السؤال اللي الحارس بيقيسه زي ما هو: **بعد الحفظ الفاتورة في
 * القايمة اللي المستخدم بيشوفها، وبتعديلها مرة واحدة بالعدد الجديد**.
 */
const readScreenList = async (): Promise<Array<Record<string, unknown>>> => {
  const { unionByFreshness } = await import("./data");
  const { readSavedEntryNamed } = await import("./offline-cache");
  const { scopeKey } = await import("./rep-scope");
  const names = ["invoices_saved", `invoices:${scopeKey()}`, "invoices", `invoices_full:${scopeKey()}`, "invoices_full"];
  const lists: Array<{ rows?: Invoice[]; savedAt: number }> = [];
  for (const name of names) {
    const stamped = await readSavedEntryNamed<Invoice[]>(USER, name).catch(() => undefined);
    const rows = Array.isArray(stamped?.data) ? stamped!.data : undefined;
    lists.push(rows ? { rows, savedAt: stamped?.savedAt ?? 0 } : { savedAt: stamped?.savedAt ?? 0 });
  }
  return unionByFreshness(lists) as unknown as Array<Record<string, unknown>>;
};

describe("حفظ فاتورة: كل مرايا القايمة بتتحدّث بنفس الصف", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it("التلاتة فيهم الفاتورة بعد الحفظ", async () => {
    const { rememberLocalInvoice, flushPendingLocalInvoices } = await import("./invoice-cache");
    await rememberLocalInvoice(USER, inv());
    await flushPendingLocalInvoices();

    const rows = await readScreenList();
    const hits = rows.filter((r) => r["id"] === "i9");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.["total"]).toBe(400);
  });

  it("تعديل فاتورة موجودة: كل مرايا القايمة بتشيل العدد الجديد مش القديم", async () => {
    const { rememberLocalInvoice, flushPendingLocalInvoices } = await import("./invoice-cache");
    await rememberLocalInvoice(USER, inv({ total: 300 }));
    await flushPendingLocalInvoices();
    await rememberLocalInvoice(USER, inv({ total: 400 }));
    await flushPendingLocalInvoices();

    const rows = await readScreenList();
    expect(rows.filter((r) => r["id"] === "i9")).toHaveLength(1);
    expect(rows.find((r) => r["id"] === "i9")?.["total"]).toBe(400);
  });
});
