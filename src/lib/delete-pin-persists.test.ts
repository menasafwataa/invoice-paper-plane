import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { rememberLock } from "./settings-fallback";

/**
 * **«اطلب الرقم السري قبل الحذف» لازم يتحفظ** (٣٠ ديسمبر ٢٠٢٦): الشاشة كانت بتحفظ
 * `pin_for_delete: true` في الإعدادات، لكن ذاكرة القفل (`rememberLock`) كانت بتتكتب في مسارات
 * القراءة بس — والقراءة بتبني الحقل من `lock.pinForDelete ?? devicePatch`، فالذاكرة القديمة
 * (`false`) تغلب المحفوظ، والحقل يرجع فاضي بعد الريلود والحذف ما بيسألش.
 */
describe("حفظ إعداد الرقم السري للحذف", () => {
  it("rememberLock بيحفظ pinForDelete زي ما هو", () => {
    const store = new Map<string, string>();
    const fake = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    } as unknown as Storage;
    rememberLock({ hash: "h1", timeout: 5, pinForDelete: true }, fake);
    const saved = JSON.parse([...store.values()][0] ?? "{}") as { pinForDelete?: boolean };
    expect(saved.pinForDelete).toBe(true);
  });

  it("مسار الحفظ في الشاشة بينادي rememberLock — مش القراءة بس", () => {
    const src = readFileSync("src/routes/_authenticated/settings.tsx", "utf8");
    expect(src).toContain("rememberLock({ hash: pinHash, timeout: lockTimeout, pinForDelete: lockOn && pinForDelete })");
  });
});
