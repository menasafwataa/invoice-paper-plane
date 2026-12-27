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

describe("حفظ فاتورة: كل مرايا القايمة بتتحدّث بنفس الصف", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it("التلاتة فيهم الفاتورة بعد الحفظ", async () => {
    const { rememberLocalInvoice, flushPendingLocalInvoices } = await import("./invoice-cache");
    await rememberLocalInvoice(USER, inv());
    await flushPendingLocalInvoices();

    for (const name of ["invoices_full:owner", "invoices:owner", "invoices_recent:owner"]) {
      const rows = await readList(name);
      const hit = rows.find((r) => r["id"] === "i9");
      expect(hit, name).toBeTruthy();
      expect(hit?.["total"], name).toBe(400);
    }
  });

  it("تعديل فاتورة موجودة: كل مرايا القايمة بتشيل العدد الجديد مش القديم", async () => {
    const { rememberLocalInvoice, flushPendingLocalInvoices } = await import("./invoice-cache");
    await rememberLocalInvoice(USER, inv({ total: 300 }));
    await flushPendingLocalInvoices();
    await rememberLocalInvoice(USER, inv({ total: 400 }));
    await flushPendingLocalInvoices();

    for (const name of ["invoices_full:owner", "invoices:owner", "invoices_recent:owner"]) {
      const rows = await readList(name);
      expect(rows.filter((r) => r["id"] === "i9"), name).toHaveLength(1);
      expect(rows.find((r) => r["id"] === "i9")?.["total"], name).toBe(400);
    }
  });
});
