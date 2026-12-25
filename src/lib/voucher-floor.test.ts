import { describe, it, expect } from "vitest";
import { assignVoucherNumbers, voucherNumberOf, emptyStore } from "./voucher-numbers";

/** مخزن في الذاكرة: نفس واجهة `Storage` اللي الملف بيستخدمها. */
function mem(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
  } as Storage;
}

const KEY = (c: string) => `voucher-numbers-v1:${c}`;

describe("العدّاد ما ينزلش تحت أعلى رقم موجود", () => {
  it("بعد استرجاع: سندات بأرقام RC-00001 وRC-00002 ⇒ السند الجديد RC-00003 مش RC-00001", () => {
    const ls = mem();
    // حالة الاسترجاع بالحرف: السندات جاية بأرقامها، والخزنة فيها الأرقام بس العدّاد صفر.
    ls.setItem(KEY("co"), JSON.stringify({ byId: { a: "RC-00001", b: "RC-00002" }, last: { in: 0, out: 0 } }));
    const rows = [
      { id: "a", created_at: "2026-12-20T10:00:00Z", number: "RC-00001", party_type: "customer", amount: 10 },
      { id: "b", created_at: "2026-12-21T10:00:00Z", number: "RC-00002", party_type: "customer", amount: 20 },
      { id: "c", created_at: "2026-12-25T10:00:00Z", party_type: "customer", amount: 30 },
    ];
    const store = assignVoucherNumbers("co", rows, ls);
    expect(voucherNumberOf(store, "c")).toBe("RC-00003");
  });

  it("سند جديد من غير خزنة أصلاً: RC-00001", () => {
    const ls = mem();
    const store = assignVoucherNumbers("co2", [{ id: "x", created_at: "2026-12-25T10:00:00Z", party_type: "customer", amount: 5 }], ls);
    expect(voucherNumberOf(store, "x")).toBe("RC-00001");
    expect(emptyStore().last.in).toBe(0);
  });
});
