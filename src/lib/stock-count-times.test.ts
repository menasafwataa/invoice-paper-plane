import { beforeEach, describe, expect, it } from "vitest";
import { countTimesOf, rememberCounts, rememberCountsStrict } from "./stock-count-times";

/**
 * **وقت العدّ لازم يتسجل، وإلا العدّ يرجع للقديم** (٢٦ ديسمبر ٢٠٢٦، vc386/387).
 *
 * شكوى مينا: «اعتماد الجرد رجع على الجرد القديم» (٢١ ديسمبر ١٢:٣١ ص) و«خليت السالب صفر ورجع
 * بالسالب» (١:٤٧ ص). السبب إن `rememberCounts` كانت بتتنادى بشرط `if (uid && …)`، ولو المستخدم مش
 * معروف أو التخزين رفض، الكمية بتتحفظ ووقت العدّ لأ — وبعد الريلود `applySavedStockAfterCounts`
 * تاخد مسار «مفيش عدّ» وتحسب الحركة كلها تاني.
 */

const USER = "local-test-user";

function memoryStorage(): Storage {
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

describe("rememberCountsStrict", () => {
  beforeEach(() => {
    (globalThis as { localStorage?: Storage }).localStorage = memoryStorage();
  });

  it("بيسجّل العدّ وبيرجّع مفيش فايت", () => {
    expect(rememberCountsStrict(USER, ["p1", "p2"], 1000)).toEqual([]);
    const saved = countTimesOf(USER);
    expect(saved.get("p1")).toBe(1000);
    expect(saved.get("p2")).toBe(1000);
  });

  it("مفيش مستخدم ⇒ كل الأصناف بترجع فايتة (الشاشة تقولها)", () => {
    expect(rememberCountsStrict(null, ["p1"])).toEqual(["p1"]);
    expect(rememberCountsStrict(undefined, ["p1"])).toEqual(["p1"]);
  });

  it("التخزين رفض ⇒ الأصناف بترجع فايتة مش بتعدّي بصمت", () => {
    const storage = memoryStorage();
    storage.setItem = () => {
      throw new Error("quota");
    };
    (globalThis as { localStorage?: Storage }).localStorage = storage;
    expect(rememberCountsStrict(USER, ["p1"])).toEqual(["p1"]);
    expect(countTimesOf(USER).size).toBe(0);
  });

  it("الصنف اللي وقتُه اتسجل قبل كده ما بيضيعش لما يتسجل غيره", () => {
    rememberCounts(USER, ["p1"], 500);
    expect(rememberCountsStrict(USER, ["p2"], 900)).toEqual([]);
    const saved = countTimesOf(USER);
    expect(saved.get("p1")).toBe(500);
    expect(saved.get("p2")).toBe(900);
  });
});
