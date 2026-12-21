import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: async () => ({ data: null, error: null }),
    from: () => ({ select: () => ({ order: () => ({ range: async () => ({ data: [], error: null }) }) }) }),
    auth: { getSession: async () => ({ data: { session: null } }) },
  },
}));

const { withStableIds } = await import("@/lib/backup");
const { readRestoreProgress, writeRestoreProgress, clearRestoreProgress, restoreProgressText, restoreTables } =
  await import("@/lib/restore-progress");
const { restoreToDevice } = await import("@/lib/restore-local");
const { resetOfflineCacheForTests } = await import("@/lib/offline-cache");
const backupScreen = (await import("node:fs")).readFileSync("src/routes/_authenticated/backup.tsx", "utf8");

const UID = "u-restore";

beforeEach(async () => {
  localStorage.clear();
  await resetOfflineCacheForTests();
});

describe("النسخة: كل صف ليه id", () => {
  it("صف من غير id بياخد id ثابت", () => {
    const one = withStableIds({ payments: [{ amount: 50, notes: "سند" }] }) as { payments: Array<{ id: string }> };
    const two = withStableIds({ payments: [{ amount: 50, notes: "سند" }] }) as { payments: Array<{ id: string }> };
    expect(one.payments[0]!.id).toBeTruthy();
    expect(one.payments[0]!.id).toBe(two.payments[0]!.id);
  });

  it("الـid الموجود ما بيتغيّرش", () => {
    const out = withStableIds({ payments: [{ id: "p1", amount: 50 }] }) as { payments: Array<{ id: string }> };
    expect(out.payments[0]!.id).toBe("p1");
  });

  it("جداول من غير عمود id ما بتاخدش id", () => {
    const out = withStableIds({ product_stock: [{ product_id: "x", qty: 1 }] }) as { product_stock: Array<{ id?: string }> };
    expect(out.product_stock[0]!.id).toBeUndefined();
  });
});

describe("الاسترجاع الناقص: بيتسجل، وبيتكمل من مكانه", () => {
  it("«اتعمل ٣ من ٧» بالنص", () => {
    const tables = restoreTables().slice(0, 7);
    writeRestoreProgress(UID, { at: 1, label: "f", done: tables.slice(0, 3), remaining: tables.slice(3), total: 7 });
    expect(restoreProgressText(readRestoreProgress(UID)!)).toBe("اتعمل 3 من 7");
  });

  it("استرجاع كامل بيمسح السجل", async () => {
    const parsed = { products: [{ id: "p1", name: "صنف" }] };
    await restoreToDevice(parsed, { userId: UID });
    expect(readRestoreProgress(UID)).toBeNull();
  });

  it("استرجاع جزئي بيسيب الباقي، والاستكمال بيكتبه", async () => {
    const parsed = {
      products: [{ id: "p1", name: "صنف" }],
      customers: [{ id: "c1", name: "عميل" }],
      payments: [{ id: "m1", amount: 10 }],
    };
    const first = await restoreToDevice(parsed, { userId: UID, only: ["products"] });
    expect(first.written.map((w) => w.table)).toEqual(["products"]);
    const left = readRestoreProgress(UID)!;
    expect(left.done).toContain("products");
    expect(left.remaining).toContain("customers");
    expect(left.remaining).toContain("payments");

    const second = await restoreToDevice(parsed, { userId: UID, only: left.remaining });
    expect(second.written.map((w) => w.table).sort()).toEqual(["customers", "payments"]);
    expect(readRestoreProgress(UID)).toBeNull();
  });

  it("السجل بيتشال يدويًا", () => {
    writeRestoreProgress(UID, { at: 1, label: "f", done: ["products"], remaining: ["customers"], total: 2 });
    clearRestoreProgress(UID);
    expect(readRestoreProgress(UID)).toBeNull();
  });
});

describe("زرار «كمّل الاسترجاع» على شاشة النسخة", () => {
  it("بيظهر بس لما فيه استرجاع ناقص متسجل", () => {
    expect(backupScreen).toContain("{resume && (");
    expect(backupScreen).toContain("readRestoreProgress(user.id)");
  });

  it("وبيقول اتعمل كام من كام", () => {
    expect(backupScreen).toContain("restoreProgressText(resume)");
  });

  it("وبيكتب الجداول اللي فاضلة بس", () => {
    expect(backupScreen).toContain("only: resume.remaining");
  });
});

describe("النسخة بتحمل أرقام الفواتير المحجوزة", () => {
  it("invoice_number_blocks في جداول النسخة", async () => {
    const { BACKUP_TABLES } = await import("@/lib/backup");
    expect([...BACKUP_TABLES]).toContain("invoice_number_blocks");
  });
});
