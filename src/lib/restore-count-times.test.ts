import { describe, expect, it } from "vitest";
import { countTimesFromFile, countTimesOf, rememberCounts, rememberRestoredCountTimes } from "./stock-count-times";

/**
 * **أوقات الجرد بترجع مع الاستعادة** (٢٩ ديسمبر ٢٠٢٦).
 *
 * الشاشة بتحسب: `products.qty` + حركة المستندات اللي **بعد** وقت الجرد. الوقت ده محفوظ على الجهاز
 * لوحده ومش في ملف النسخة، فبعد أي استعادة كان بيرجع فاضي ⇒ الشاشة تضيف كل فواتير التاريخ فوق
 * الرصيد اللي الجرد قفله. التست بيثبت إن الأوقات بتتقري من حركات الجرد في الملف وبتتكتب على الجهاز.
 */
describe("أوقات الجرد من ملف النسخة", () => {
  const file = {
    stock_movements: [
      { id: "q:count:0", product_id: "p1", kind: "count", qty: 12, created_at: "2026-12-21T15:48:33.652Z" },
      { id: "q:count:1", product_id: "p2", kind: "count", qty: -3, created_at: "2026-12-23T00:23:24.056Z" },
      { id: "m1", product_id: "p1", kind: "manual", qty: 1, created_at: "2026-12-24T00:00:00.000Z" },
      { id: "q:count:2", product_id: "p3", kind: "count", qty: 5, created_at: "not a date" },
      { id: "q:count:3", kind: "count", qty: 5, created_at: "2026-12-22T00:00:00.000Z" },
    ],
  };

  it("بياخد حركات الجرد بس، وبس اللي ليها صنف وتاريخ صحيح", () => {
    const out = countTimesFromFile(file as never);
    expect(out.map((t) => t.productId)).toEqual(["p1", "p2"]);
    expect(out[0]!.at).toBe(Date.parse("2026-12-21T15:48:33.652Z"));
    expect(out[1]!.at).toBe(Date.parse("2026-12-23T00:23:24.056Z"));
  });

  it("ملف مفيهوش حركات جرد: مفيش أوقات، ومفيش كتابة", () => {
    expect(countTimesFromFile({ stock_movements: [] } as never)).toEqual([]);
    expect(countTimesFromFile({} as never)).toEqual([]);
    expect(rememberRestoredCountTimes({} as never, "")).toBe(0);
  });

  it("الكتابة على الجهاز: الرصيد يتحسب بعد الاستعادة من نفس وقت الجرد", () => {
    const store = new Map<string, string>();
    (globalThis as unknown as { localStorage: Storage }).localStorage = {
      get length() {
        return store.size;
      },
      key: (i: number) => [...store.keys()][i] ?? null,
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    } as Storage;
    expect(rememberRestoredCountTimes(file as never, "u1")).toBe(2);
    const times = countTimesOf("u1");
    expect(times.get("p1")).toBe(Date.parse("2026-12-21T15:48:33.652Z"));
    expect(times.get("p2")).toBe(Date.parse("2026-12-23T00:23:24.056Z"));
    expect(times.has("p3")).toBe(false);
    expect(countTimesOf("u2").size).toBe(0);
  });
  it("الكتابة استبدال: صنف اتعدّ على الجهاز ومش في الملف بيتشال وقته", () => {
    rememberCounts("u3", ["p1", "p9"], Date.parse("2026-12-28T00:00:00.000Z"));
    expect(countTimesOf("u3").size).toBe(2);
    rememberRestoredCountTimes({ stock_movements: [file.stock_movements[0]] } as never, "u3");
    const after = countTimesOf("u3");
    expect([...after.keys()]).toEqual(["p1"]);
    expect(after.get("p1")).toBe(Date.parse("2026-12-21T15:48:33.652Z"));
  });

  it("مسار الجهاز بينادي الكتابة — الشاشة بتنادي restoreToDevice مش restoreBackup", async () => {
    const src = await import("node:fs").then((fs) => fs.readFileSync("src/lib/restore-local.ts", "utf8"));
    expect(src).toContain("rememberRestoredCountTimes(data, userId)");
  });
});
