import { describe, expect, it } from "vitest";
import {
  assignVoucherNumbers,
  emptyStore,
  formatVoucherNumber,
  readVoucherNumbers,
  voucherDirectionOf,
  mergeVoucherNumbers,
  voucherNumberOf,
} from "./voucher-numbers";

/** خزنة في الذاكرة — الاختبار ما بيلمسش localStorage. */
function memoryStore(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
  } as Storage;
}

const voucher = (id: string, created_at: string, extra: Partial<{ direction: string; party_type: string; amount: number }> = {}) => ({
  id,
  created_at,
  ...extra,
});

describe("رقم السند", () => {
  it("بادئة القبض والصرف، والرقم خمس خانات", () => {
    expect(formatVoucherNumber("in", 42)).toBe("RC-00042");
    expect(formatVoucherNumber("out", 7)).toBe("PV-00007");
    expect(formatVoucherNumber("in", 123456)).toBe("RC-123456");
  });

  it("الاتجاه من المخزّن، وإلا من إشارة المبلغ، وإلا من نوع الطرف", () => {
    expect(voucherDirectionOf({ id: "a", created_at: "", direction: "out", amount: 10 })).toBe("out");
    expect(voucherDirectionOf({ id: "a", created_at: "", amount: -10 })).toBe("out");
    expect(voucherDirectionOf({ id: "a", created_at: "", party_type: "supplier", amount: 10 })).toBe("out");
    expect(voucherDirectionOf({ id: "a", created_at: "", party_type: "customer", amount: 10 })).toBe("in");
  });

  it("كل سند بياخد رقم، والأقدم بياخد الأصغر", () => {
    const ls = memoryStore();
    const s = assignVoucherNumbers(
      "c1",
      [voucher("new", "2026-12-24T10:00:00Z"), voucher("old", "2026-12-01T09:00:00Z")],
      ls,
    );
    expect(voucherNumberOf(s, "old")).toBe("RC-00001");
    expect(voucherNumberOf(s, "new")).toBe("RC-00002");
  });

  it("الرقم ما بيتغيّرش لما السند يتعرض تاني، والعداد ما بيرجعش لورا", () => {
    const ls = memoryStore();
    const first = assignVoucherNumbers("c1", [voucher("a", "2026-12-01T09:00:00Z")], ls);
    const again = assignVoucherNumbers("c1", [voucher("a", "2026-12-01T09:00:00Z")], ls);
    expect(voucherNumberOf(again, "a")).toBe(voucherNumberOf(first, "a"));
    // سند جديد بعد حذف القديم: بياخد ٢ مش ١ — رقم اتطبع على ورق ما بيتعادش.
    const afterDelete = assignVoucherNumbers("c1", [voucher("b", "2026-12-02T09:00:00Z")], ls);
    expect(voucherNumberOf(afterDelete, "b")).toBe("RC-00002");
  });

  it("القبض والصرف عدّادين منفصلين، والشركة التانية عدّاد جديد", () => {
    const ls = memoryStore();
    const s = assignVoucherNumbers(
      "c1",
      [voucher("in1", "2026-12-01T09:00:00Z", { direction: "in" }), voucher("out1", "2026-12-01T10:00:00Z", { direction: "out" })],
      ls,
    );
    expect(voucherNumberOf(s, "in1")).toBe("RC-00001");
    expect(voucherNumberOf(s, "out1")).toBe("PV-00001");
    const other = assignVoucherNumbers("c2", [voucher("x", "2026-12-01T09:00:00Z")], ls);
    expect(voucherNumberOf(other, "x")).toBe("RC-00001");
    expect(readVoucherNumbers("c2", ls).last.in).toBe(1);
  });

  it("خزنة فاضية أو تالفة = صفر، مش انفجار", () => {
    const ls = memoryStore();
    ls.setItem("voucher-numbers-v1:c9", "{not json");
    expect(readVoucherNumbers("c9", ls)).toEqual(emptyStore());
    expect(assignVoucherNumbers("c9", [], ls)).toEqual(emptyStore());
  });

  it("النسخة بترجع الأرقام، وسند ليه رقم ما بيتغيّرش", () => {
    const ls = memoryStore();
    assignVoucherNumbers("c1", [voucher("a", "2026-12-01T09:00:00Z")], ls);
    const merged = mergeVoucherNumbers("c1", { byId: { a: "RC-00009", b: "RC-00004" }, last: { in: 9, out: 0 } }, ls);
    // الموجود على الجهاز بيفوز، والناقص بيدخل.
    expect(voucherNumberOf(merged, "a")).toBe("RC-00001");
    expect(voucherNumberOf(merged, "b")).toBe("RC-00004");
    // والعداد بياخد الأعلى، فالسند اللي بعده بياخد ١٠ مش ٢.
    const nextOne = assignVoucherNumbers("c1", [voucher("c", "2026-12-05T09:00:00Z")], ls);
    expect(voucherNumberOf(nextOne, "c")).toBe("RC-00010");
  });

  it("ملف قديم من غير أرقام ما بيلخبطش العدّاد", () => {
    const ls = memoryStore();
    expect(mergeVoucherNumbers("c1", null, ls).last).toEqual({ in: 0, out: 0 });
    expect(mergeVoucherNumbers("c1", { byId: { x: "bad" } }, ls).byId).toEqual({ x: "bad" });
  });
});
