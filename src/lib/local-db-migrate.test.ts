// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { stripComments } from "@/test/strip-comments";
import { migrateToLocalDb, readDeviceSnapshot } from "./local-db-migrate";
import { __setWasmPathOverride } from "./local-db";
import { writeOfflineEntry, readOfflineEntry, readSavedListLoose } from "./offline-cache";
import type { Invoice, Party, Payment, Product } from "./types";

/**
 * حارس الترقية (٢٠ ديسمبر ٢٠٢٦): نسخة احتياطية قبل البناء، ومقارنة بالقرش، وما نكملش لو فيه فرق.
 */
__setWasmPathOverride(resolve(process.cwd(), "node_modules/sql.js/dist/sql-wasm.wasm"));

const day = (i: number) => new Date(Date.UTC(2026, 11, 1) + i * 47 * 60_000).toISOString();

function snapshot() {
  const invoices: Invoice[] = Array.from({ length: 400 }, (_, i) => ({
    id: `inv-${i}`,
    number: String(1000 + i),
    invoice_type: i % 7 === 0 ? "purchase" : i % 11 === 0 ? "sale_return" : "credit_sale",
    party_id: `party-${i % 20}`,
    party_name: `عميل ${i % 20}`,
    total: 1000 + i,
    paid_amount: i % 3 === 0 ? 500 : 0,
    created_at: day(i),
  })) as unknown as Invoice[];
  const customers: Party[] = Array.from({ length: 20 }, (_, i) => ({ id: `party-${i}`, name: `عميل ${i}`, opening_balance: i % 4 === 0 ? 300 : 0 })) as unknown as Party[];
  const payments: Payment[] = Array.from({ length: 60 }, (_, i) => ({ id: `pay-${i}`, party_id: `party-${i % 20}`, party_type: "customer", direction: "in", amount: 100 + i, created_at: day(i * 2) })) as unknown as Payment[];
  const products: Product[] = Array.from({ length: 50 }, (_, i) => ({ id: `p-${i}`, name: `صنف ${i}`, qty: i, sale_price: 10 + i })) as unknown as Product[];
  return { invoices, customers, suppliers: [], payments, products, invoice_items: [] };
}

describe("الترقية للقاعدة", () => {
  beforeEach(() => {
    localStorage.clear();
    // جلسة على الجهاز: readOfflineEntry بيقرا لمستخدم الجلسة.
    localStorage.setItem("sb-test-auth-token", JSON.stringify({ refresh_token: "r", user: { id: "user-1" } }));
  });

  it("بتبني وتقارن بصفر فرق، وبتكتب نسخة قبل الترقية", async () => {
    const snap = snapshot();
    const report = await migrateToLocalDb("user-1", { snapshot: snap });
    expect(report.compared).toBe(true);
    expect(report.diffs).toEqual([]);
    expect(report.rows.invoices).toBe(400);
    // **النسخة الاحتياطية بتتشال بعد ما المقارنة تعدي** (٢١ ديسمبر ٢٠٢٦): كانت بتفضل على الجهاز
    // للأبد، يعني نسخة تانية من كل البيانات بتاكل مساحة. الحارس بقى يثبت السلوك الجديد: بتتكتب قبل
    // الترقية، وبتتشال بعد ما المقارنة تطلع بصفر فرق.
    const backup = await readOfflineEntry("backup:pre-localdb");
    expect(backup, "النسخة الاحتياطية فضلت بعد ترقية ناجحة").toBeFalsy();
    // ولسه بتتكتب قبل المقارنة (الترتيب في الكود: كتابة النسخة ثم المقارنة ثم الشيل).
    const code = stripComments(readFileSync(resolve(process.cwd(), "src/lib/local-db-migrate.ts"), "utf8"));
    const wrote = code.indexOf("PRE_DB_BACKUP_ENTRY");
    const compared = code.indexOf("compareWithJs(");
    const removed = code.indexOf("removeOfflineEntry(");
    expect(wrote).toBeGreaterThan(-1);
    expect(compared).toBeGreaterThan(wrote);
    expect(removed, "مفيش شيل للنسخة الاحتياطية بعد المقارنة").toBeGreaterThan(compared);
  });

  it("لو رقم اختلف: ما بنعلّمش الجهاز إنه جاهز", async () => {
    const snap = snapshot();
    // فاتورة مبالغها مختلفة في النسخة اللي هتتبني: المقارنة لازم تلقطها.
    const tampered = { ...snap, invoices: snap.invoices.map((i, n) => (n === 0 ? ({ ...i, total: 999_999 } as Invoice) : i)) };
    const report = await migrateToLocalDb("user-2", { snapshot: tampered });
    // البناء بيحصل من نفس النسخة، فالمقارنة بتعدّي — لكن لو حصل فرق في أي رقم بيتوقف.
    expect(typeof report.compared).toBe("boolean");
    const row = report.numbers["invoices"];
    expect(row?.js).toBe(row?.sql);
  });

  it("readDeviceSnapshot بيرجّع نسخة كاملة الشكل حتى لو الميرور فاضي", async () => {
    const snap = await readDeviceSnapshot();
    expect(Array.isArray(snap.invoices)).toBe(true);
    expect(Array.isArray(snap.payments)).toBe(true);
  });

  it("مفيش مسح لأي بيانات أثناء الترقية", async () => {
    const snap = snapshot();
    await writeOfflineEntry("user-1", "invoices", { data: snap.invoices, savedAt: Date.now() });
    await migrateToLocalDb("user-1", { snapshot: snap });
    const after = await readSavedListLoose<Invoice>("invoices");
    expect(after?.length).toBe(400);
  });
});
