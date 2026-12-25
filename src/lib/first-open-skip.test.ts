import { describe, expect, it } from "vitest";
import { firstOpenDone, firstOpenSkipped, skipFirstOpen } from "./first-open";

/**
 * **«بعدين» في أول فتح** (٢٤ ديسمبر ٢٠٢٦، قرار مينا): اللوحة كانت بتظهر في نص الشغل بلا مخرج.
 * التخطي بيتسجّل على الجهاز عشان ما تطلبش تاني في نص شغل، والبيانات تتطلب في وقت مناسب بعدين.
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
  it("التخطي بيتسجّل — واللوحة ما تطلبش البيانات في نص الشغل", () => {
    const ls = fakeStorage();
    expect(firstOpenDone("u1", ls)).toBe(false);
    expect(skipFirstOpen("u1", ls)).toBe(true);
    expect(firstOpenSkipped("u1", ls)).toBe(true);
    // لسه مش «خلص»: البيانات مطلوبة بعدين في وقت مناسب.
    expect(firstOpenDone("u1", ls)).toBe(false);
  });
});
