import { describe, expect, it } from "vitest";
import { deletePinNeeded, settingsWithLock } from "./delete-pin";
import { rememberLock, rememberedLock } from "./settings-fallback";

/**
 * **الحفظ بيعيش بعد الريلود** (٣٠ ديسمبر ٢٠٢٦): الخطوات اللي اتعملت على الجهاز فعليًا:
 * شغّل القفل · اكتب ١٢٣٤ · علّم «اطلب الرقم السري قبل الحذف» · احفظ · **اقفل الصفحة وافتحها** ·
 * الحقل لازم يقرا `true`. التست بيعمل نفس الحاجة على التخزين نفسه، مش على قيمة في الرام.
 */
const fakeStore = () => {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    } as unknown as Storage,
  };
};

describe("إعداد الرقم السري للحذف", () => {
  it("بعد الحفظ وإعادة الفتح: الحقل لسه true", () => {
    const s = fakeStore();
    // الحفظ: نفس اللي الشاشة بتعمله دلوقتي — الإعداد في المخزن، والذاكرة معاه.
    const patch = { pin_for_delete: true, app_pin_hash: "hash-1234" };
    s.storage.setItem("settings-patch", JSON.stringify(patch));
    rememberLock({ hash: "hash-1234", timeout: 5, pinForDelete: true }, s.storage);

    // «إعادة الفتح»: قراءة جديدة من التخزين، من غير أي قيمة في الرام.
    const rereadPatch = JSON.parse(s.storage.getItem("settings-patch") ?? "{}") as { pin_for_delete?: boolean };
    const rereadLock = rememberedLock(s.storage);
    const shown = settingsWithLock(rereadPatch, rereadLock);
    expect(shown.pin_for_delete).toBe(true);
    expect(shown.app_pin_hash).toBe("hash-1234");
  });

  it("من غير الحفظ: الحقل false — مفيش حماية وهمية", () => {
    const s = fakeStore();
    expect(settingsWithLock({}, null).pin_for_delete).toBe(false);
    expect(settingsWithLock({}, rememberedLock(s.storage)).pin_for_delete).toBe(false);
  });

  it("الحذف بيسأل عن الرقم لما الإعداد متسجل وفيه رقم سري", () => {
    expect(deletePinNeeded({ pin_for_delete: true, app_pin_hash: "h" }, true)).toBe(true);
    // إعداد متسجل بلا رقم سري = مفيش حماية، والحذف ما يسألش (مفيش حاجة يسأل بيها).
    expect(deletePinNeeded({ pin_for_delete: true, app_pin_hash: null }, true)).toBe(false);
    expect(deletePinNeeded({ pin_for_delete: false, app_pin_hash: "h" }, true)).toBe(false);
    expect(deletePinNeeded({ pin_for_delete: true, app_pin_hash: "h" }, false)).toBe(false);
    expect(deletePinNeeded(null, true)).toBe(false);
  });
});
