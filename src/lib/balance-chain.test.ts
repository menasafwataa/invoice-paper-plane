import { describe, expect, it } from "vitest";
import { chainAdjusted, chainChangesFor, effectOf, isLaterThan, writeChainAtomically } from "./balance-chain";
import { adjustStoredBalance, readStoredBalances, rememberStoredBalance, storedBalanceOf } from "./stored-balance";
import type { Invoice } from "./types";

/**
 * **سلسلة الحساب السابق والرصيد المخزّن** (٢٨ ديسمبر ٢٠٢٦).
 *
 * الأربع حالات اللي مينا طلبها: إضافة · تعديل (نفس الطرف) · تعديل (طرف مختلف) · حذف — وكل واحدة
 * بتتأكد إن كل فاتورة **بعد** الحركة «حسابها السابق» بيتغيّر بالفرق، واللي قبلها ما بيتلمسش،
 * والفاتورة القديمة اللي مالهاش بلوك ما بتتكتبش.
 */

const inv = (id: string, day: string, total: number, over: Partial<Invoice> = {}): Invoice =>
  ({
    id,
    number: id,
    invoice_type: "credit_sale",
    party_id: "p1",
    party_name: "محمود",
    party_phone: null,
    subtotal: total,
    discount: 0,
    total,
    paid_amount: 0,
    notes: null,
    stock_applied: true,
    created_at: day,
    balance_block: {
      previous: 0,
      effect: total,
      total,
      grand: total,
      paid: 0,
      remaining: total,
      current: total,
      saved_at: day,
    },
    ...over,
  }) as unknown as Invoice;

const blockOf = (invoice: Invoice) => invoice.balance_block!;

describe("isLaterThan: نفس ترتيب الكشف", () => {
  it("الوقت، وبعده رقم المستند، وبعده المعرّف", () => {
    const a = { id: "a", created_at: "2026-12-01T10:00:00+00:00", number: "10" };
    const b = { id: "b", created_at: "2026-12-01T10:00:00+00:00", number: "11" };
    expect(isLaterThan(b, a)).toBe(true);
    expect(isLaterThan(a, b)).toBe(false);
    expect(isLaterThan(a, a)).toBe(false);
  });
});

describe("إضافة فاتورة", () => {
  it("اللي بعدها بيتغيّر حسابها السابق بالفرق، واللي قبلها ما بيتلمسش", () => {
    const earlier = inv("1001", "2026-12-01T10:00:00+00:00", 300);
    const later = inv("1002", "2026-12-05T10:00:00+00:00", 500);
    const changes = chainChangesFor({
      effect: 200,
      partyId: "p1",
      anchor: { id: "1003", created_at: "2026-12-03T10:00:00+00:00", number: "1003" },
    });
    expect(changes).toEqual([
      { partyId: "p1", anchor: { id: "1003", created_at: "2026-12-03T10:00:00+00:00", number: "1003" }, delta: 200 },
    ]);
    const updated = chainAdjusted([earlier, later], changes[0]!);
    expect(updated.map((r) => r.id)).toEqual(["1002"]);
    expect(blockOf(updated[0]!)).toMatchObject({ previous: 200, grand: 700, current: 700, total: 500, remaining: 500 });
  });

  it("فاتورة مالهاش بلوك (قديمة) ما بتتكتبش", () => {
    const old = inv("1000", "2026-12-01T10:00:00+00:00", 300, { balance_block: null });
    const later = inv("1002", "2026-12-05T10:00:00+00:00", 500);
    const updated = chainAdjusted([old, later], {
      partyId: "p1",
      anchor: { id: "1003", created_at: "2026-12-03T10:00:00+00:00", number: "1003" },
      delta: 200,
    });
    expect(updated.map((r) => r.id)).toEqual(["1002"]);
  });
});

describe("تعديل فاتورة", () => {
  it("نفس الطرف: الفرق بين الأثر الجديد والقديم", () => {
    expect(
      chainChangesFor({
        effect: 1200,
        partyId: "p1",
        anchor: { id: "1002", created_at: "2026-12-05T10:00:00+00:00", number: "1002" },
        before: { effect: 1000, partyId: "p1" },
      }),
    ).toEqual([
      { partyId: "p1", anchor: { id: "1002", created_at: "2026-12-05T10:00:00+00:00", number: "1002" }, delta: 200 },
    ]);
  });

  it("طرف مختلف: القديم بيتشال بأثره القديم والجديد بيتضاف بأثره الجديد", () => {
    const changes = chainChangesFor({
      effect: 800,
      partyId: "p2",
      anchor: { id: "1002", created_at: "2026-12-05T10:00:00+00:00", number: "1002" },
      before: { effect: 1000, partyId: "p1" },
    });
    expect(changes).toEqual([
      { partyId: "p1", anchor: { id: "1002", created_at: "2026-12-05T10:00:00+00:00", number: "1002" }, delta: -1000 },
      { partyId: "p2", anchor: { id: "1002", created_at: "2026-12-05T10:00:00+00:00", number: "1002" }, delta: 800 },
    ]);
  });

  it("الفاتورة المعدّلة نفسها ما بتتغيّرش في السلسلة (بلوكها بيتحسب من جديد في الحفظ)", () => {
    const edited = inv("1002", "2026-12-05T10:00:00+00:00", 500);
    const later = inv("1003", "2026-12-06T10:00:00+00:00", 100);
    const updated = chainAdjusted([edited, later], {
      partyId: "p1",
      anchor: { id: "1002", created_at: "2026-12-05T10:00:00+00:00", number: "1002" },
      delta: 200,
    });
    expect(updated.map((r) => r.id)).toEqual(["1003"]);
    expect(blockOf(updated[0]!).previous).toBe(200);
  });
});

describe("حذف فاتورة", () => {
  it("الأثر بالسالب على اللي بعدها وعلى رصيد الطرف المخزّن", () => {
    localStorage.clear();
    rememberStoredBalance("u1", "p1", 1800);
    const later = inv("1003", "2026-12-06T10:00:00+00:00", 100);
    const deleted = inv("1002", "2026-12-05T10:00:00+00:00", 500);
    const changes = chainChangesFor({
      effect: 0,
      partyId: "p1",
      anchor: { id: "1002", created_at: "2026-12-05T10:00:00+00:00", number: "1002" },
      before: { effect: effectOf(deleted), partyId: "p1" },
    });
    expect(changes[0]!.delta).toBe(-500);
    const updated = chainAdjusted([deleted, later], changes[0]!);
    expect(updated.map((r) => r.id)).toEqual(["1003"]);
    expect(blockOf(updated[0]!).previous).toBe(-500);
    expect(adjustStoredBalance("u1", "p1", -500)).toBe(1300);
    expect(storedBalanceOf("u1", "p1")).toBe(1300);
  });
});

describe("الرصيد المخزّن على الطرف", () => {
  it("مش معروف ⇒ null (ما بنخترعش صفر)", () => {
    localStorage.clear();
    expect(storedBalanceOf("u1", "p1")).toBeNull();
    expect(adjustStoredBalance("u1", "p1", 100)).toBeNull();
    expect(readStoredBalances("u1").size).toBe(0);
  });

  it("بيتحفظ وبيتقرا وبيتحرك بالفرق", () => {
    localStorage.clear();
    rememberStoredBalance("u1", "p1", 1500.005);
    expect(storedBalanceOf("u1", "p1")).toBe(1500.01);
    expect(adjustStoredBalance("u1", "p1", -0.01)).toBe(1500);
  });
});

describe("حفظة واحدة: الكتابة بترجع لو فشلت", () => {
  it("لو صف في النص فشل، اللي اتكتب قبله بيرجع لحاله", async () => {
    const rows = [inv("1", "2026-12-01T10:00:00+00:00", 100), inv("2", "2026-12-02T10:00:00+00:00", 100), inv("3", "2026-12-03T10:00:00+00:00", 100)];
    const written: string[] = [];
    const calls: string[] = [];
    await expect(
      writeChainAtomically(
        rows.map((row) => ({ before: row, after: { ...row, total: 999 } as Invoice })),
        async (row) => {
          calls.push(`${row.id}:${row.total}`);
          if (row.id === "2" && row.total === 999) throw new Error("offline");
          written.push(row.id);
        },
      ),
    ).rejects.toThrow("offline");
    // 1 اتعمله ٩٩٩، 2 فشل، وبعدها 1 رجع لحاله — و3 ما اتلمسش.
    expect(calls).toEqual(["1:999", "2:999", "1:100"]);
    // 1 اتعمله ٩٩٩ وبعدين اترجع لـ100 — يعني اتنين كتابة على نفس الصف، و2 و3 ما اتكتبوش.
    expect(written).toEqual(["1", "1"]);
  });
});
