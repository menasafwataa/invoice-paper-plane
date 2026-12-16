import { describe, expect, it } from "vitest";
import { rememberedLock, rememberLock } from "./settings-fallback";

/**
 * الإعدادات لما ترجع لقيمة افتراضية (م٤): الشاشات ما تسقطش، **والقفل ما يتفتحش**.
 *
 * لو `settingsQuery` رجّع `EMPTY_SETTINGS` (بصمة PIN فاضية) من غير ما نتذكّر البصمة الحقيقية،
 * `route.tsx` هيشوف `hasPin = false` ويفتح البرنامج من غير قفل — ثغرة بدل إصلاح.
 */
const fake = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};

describe("تذكّر قفل الجهاز", () => {
  it("بيحفظ البصمة والمهلة وقت ما الإعدادات الحقيقية توصل، ويرجّعهم بعدين", () => {
    const s = fake();
    rememberLock({ hash: "abc123", timeout: 5, pinForDelete: true }, s);
    expect(rememberedLock(s)).toEqual({ hash: "abc123", timeout: 5, pinForDelete: true });
  });

  it("من غير أي حاجة محفوظة: قفل مفتوح زي الأول (مفيش PIN أصلاً)", () => {
    expect(rememberedLock(fake())).toEqual({ hash: null, timeout: -1, pinForDelete: false });
  });

  it("بصمة اتشالت (المستخدم لغى الـPIN): التذكير بيتمسح", () => {
    const s = fake();
    rememberLock({ hash: "abc123", timeout: 5, pinForDelete: true }, s);
    rememberLock({ hash: null, timeout: -1, pinForDelete: false }, s);
    expect(rememberedLock(s).hash).toBeNull();
  });

  it("تخزين مقفول أو بايظ: بيرجع القيمة الافتراضية من غير ما يرمي", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => undefined,
    };
    expect(() => rememberLock({ hash: "x", timeout: 1, pinForDelete: true }, broken)).not.toThrow();
    expect(rememberedLock(broken)).toEqual({ hash: null, timeout: -1, pinForDelete: false });
  });
});
