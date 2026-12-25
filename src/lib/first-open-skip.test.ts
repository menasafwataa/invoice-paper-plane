import { describe, expect, it } from "vitest";
import { firstOpenDone, firstOpenSkipped, skipFirstOpen } from "./first-open";

/**
 * **«بعدين» في أول فتح** (قرار مينا، ٢٥ ديسمبر ٢٠٢٦): الشاشة الأول، ومفيش قفل يمنع حد من
 * استخدام البرنامج — بس التخطي **للجلسة دي بس**، فالشاشة ترجع في الفتحة الجاية لحد ما البيانات
 * تتكتب. (قبل كده كان بيتسجل على الجهاز للأبد، فالشاشة كانت تختفي والبيانات ما توصلش.)
 */
function fakeStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => { m.delete(k); },
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
  } as Storage;
}

describe("تخطي أول فتح", () => {
  it("التخطي بيدخل البرنامج في نفس الجلسة", () => {
    const session = fakeStorage();
    const device = fakeStorage();
    expect(firstOpenDone("u1", device)).toBe(false);
    expect(skipFirstOpen("u1", session)).toBe(true);
    expect(firstOpenSkipped("u1", session)).toBe(true);
    // لسه مش «خلص»: البيانات مطلوبة في الفتحة الجاية.
    expect(firstOpenDone("u1", device)).toBe(false);
  });

  it("وفي الفتحة الجاية الشاشة ترجع تاني (التخطي مش محفوظ على الجهاز)", () => {
    const session = fakeStorage();
    expect(skipFirstOpen("u1", session)).toBe(true);
    const nextLaunch = fakeStorage(); // جلسة جديدة = مخزن جلسة جديد
    expect(firstOpenSkipped("u1", nextLaunch)).toBe(false);
    const device = fakeStorage();
    expect(firstOpenDone("u1", device)).toBe(false);
  });
});
