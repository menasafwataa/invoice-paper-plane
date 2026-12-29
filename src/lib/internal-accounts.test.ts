import { describe, expect, it, beforeEach } from "vitest";
import { readInternalAccounts, writeInternalKind, internalIdsFor } from "./internal-accounts";
import { receivablesReport } from "./receivables";
import type { Invoice, Party, Payment } from "./types";

/**
 * **الحساب الداخلي بمعرّفه، مش باسمه** (٢٩ ديسمبر ٢٠٢٦). التصنيف على الجهاز، وصفر كتابة على صف الطرف.
 */
const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as unknown as Storage;
});

const party = (id: string, name: string): Party => ({ id, name, phone: null, opening_balance: 0 } as unknown as Party);

describe("internal accounts", () => {
  it("التصنيف بيتحفظ وبيتقري، والشيل بيرجّعه", () => {
    writeInternalKind("u1", "p1", "owner");
    expect(readInternalAccounts("u1")).toMatchObject({ p1: "owner" });
    expect([...internalIdsFor("u1")]).toContain("p1");
    // `null` = المستخدم شال العلامة: الحساب الافتراضي ما يرجعش لوحده.
    writeInternalKind("u1", "p1", null);
    expect([...internalIdsFor("u1")]).not.toContain("p1");
  });

  it("حساب متعلّم بيتشال من مديونية العملاء ويفضل في الداخلي", () => {
    writeInternalKind("u1", "mine", "owner");
    const report = receivablesReport({
      customers: [party("mine", "مينا"), party("c1", "عميل حقيقي")],
      invoices: [
        { id: "i1", party_id: "mine", invoice_type: "credit_sale", total: 500, created_at: "2026-12-01T10:00:00Z" } as unknown as Invoice,
        { id: "i2", party_id: "c1", invoice_type: "credit_sale", total: 300, created_at: "2026-12-02T10:00:00Z" } as unknown as Invoice,
      ],
      payments: [] as Payment[],
      internalIds: internalIdsFor("u1"),
    });
    expect(report.owing.map((r) => r.id)).toEqual(["c1"]);
    expect(report.internal.map((r) => r.id)).toEqual(["mine"]);
    expect(report.total).toBe(300);
  });

  it("بالمعرّف بس: اللي اسمه من الكلمات القديمة ومش متعلّم بيفضل عميل", () => {
    const report = receivablesReport({
      customers: [party("c2", "مينا للصرافة"), party("c3", "شركة العربية")],
      invoices: [
        { id: "i3", party_id: "c2", invoice_type: "credit_sale", total: 100, created_at: "2026-12-01T10:00:00Z" } as unknown as Invoice,
        { id: "i4", party_id: "c3", invoice_type: "credit_sale", total: 200, created_at: "2026-12-01T10:00:00Z" } as unknown as Invoice,
      ],
      payments: [] as Payment[],
      internalIds: new Set<string>(),
    });
    // مطابقة الاسم القديمة كانت بتشيل عملاء حقيقيين («العربية» مثال عند مينا) — التصنيف بقى بالمعرّف.
    expect(report.owing.map((r) => r.id).sort()).toEqual(["c2", "c3"]);
    expect(report.internal).toEqual([]);
    expect(report.total).toBe(300);
  });
});
