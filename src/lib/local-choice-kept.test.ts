import { beforeEach, describe, expect, it } from "vitest";
import { applyAutoLocalOnly, isLocalOnly, networkWordsAllowed, setLocalOnly, setLocalOnlyByUser, setTeamUnknown } from "./local-only";

/**
 * **اختيار المستخدم «على الجهاز ده» ما بيتلغيش في صمت** (٢٧ ديسمبر ٢٠٢٦).
 *
 * `route.tsx` كان بيكتب فوق `local-only:v1` بقرار عدد أعضاء الفريق في كل فتحة، فاللي اختار الجهاز
 * كان بيرجع مزامنة لوحده بعد أول ريفريش — وده اللي خلّى مينا يشوف «محتاج نت» في برنامج «محلي».
 */
describe("الاختيار الصريح بيفضل", () => {
  beforeEach(() => {
    localStorage.clear();
    setLocalOnly(false);
    localStorage.clear();
  });

  it("اختيار صريح محلي، وبعدين قرار تلقائي «مزامنة» ⇒ بيفضل محلي", () => {
    setLocalOnlyByUser(true);
    expect(applyAutoLocalOnly(false)).toBe(false);
    expect(isLocalOnly()).toBe(true);
  });

  it("اختيار صريح مزامنة، وبعدين قرار تلقائي «محلي» ⇒ بيفضل مزامنة", () => {
    setLocalOnlyByUser(false);
    expect(applyAutoLocalOnly(true)).toBe(false);
    expect(isLocalOnly()).toBe(false);
  });

  it("من غير اختيار صريح، القرار التلقائي بيتطبّق", () => {
    expect(applyAutoLocalOnly(true)).toBe(true);
    expect(isLocalOnly()).toBe(true);
  });

  it("الاختيار بيفضل بعد إعادة الفتح (محفوظ على الجهاز)", () => {
    setLocalOnlyByUser(true);
    // إعادة فتح: الحالة في الذاكرة ترجع زي الأول، والقرار التلقائي بييجي من الفريق
    setLocalOnly(false);
    applyAutoLocalOnly(false);
    expect(localStorage.getItem("local-only:user:v1")).toBe("1");
  });

  it("«مش عارف» مش «محتاجة نت»: مفيش كلام عن النت وزرار التنزيل مخفي", () => {
    localStorage.clear();
    setTeamUnknown();
    expect(isLocalOnly()).toBe(false);
    expect(networkWordsAllowed()).toBe(false);
  });
});
