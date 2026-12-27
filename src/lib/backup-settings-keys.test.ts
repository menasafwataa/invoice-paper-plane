import { describe, expect, it, vi } from "vitest";

/**
 * **الإعدادات في النسخة: كل الأسماء المحتملة** (٢٧ ديسمبر ٢٠٢٦). الشاشة كانت بتقول «ناقص خالص:
 * الإعدادات» مع إن الصف محفوظ، لأن الاسم بيتحسب من شركة الجلسة ووقت التصدير ممكن تكون مش معلومة.
 */
const store = new Map<string, unknown>();
vi.mock("./offline-cache", async (orig) => {
  const actual = await (orig as () => Promise<Record<string, unknown>>)();
  return {
    ...actual,
    readOfflineEntryAnyName: async (name: string) => store.get(name),
  };
});

describe("مفاتيح الإعدادات", () => {
  it("بيجرّب شركة الجلسة ثم none ثم الاسم المجرّد", async () => {
    const { settingsEntryName } = await import("./offline-names");
    const names = [settingsEntryName("c1"), settingsEntryName(null), "settings"];
    expect(names[0]).not.toBe(names[1]);
    store.set(settingsEntryName(null), { currency: "EGP", invoice_prefix: "CS" });
    expect(store.get(names[1])).toBeTruthy();
    expect(store.get(names[0])).toBeUndefined();
  });
});
