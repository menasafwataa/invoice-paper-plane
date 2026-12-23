// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **أول فتح على جهاز جديد: صفر نداء سيرفر** (٢٣ ديسمبر ٢٠٢٦، قرار مينا: البرنامج محلي بالكامل).
 *
 * «ابدأ على الجهاز ده» كان بينادي `signInAnonymously` على السيرفر قبل ما أي شاشة تفتح. لما السيرفر
 * وقع، صاحب محل جديد شاف «تعذر الدخول الفوري. سجّل بالبريد الإلكتروني» — ومش عارف يعمل حاجة.
 * القاعدة دلوقتي: المستخدم بيتعمل على الجهاز بمعرّف `local-…`، والنت مش مطلوب خالص.
 */
const fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));

beforeEach(() => {
  localStorage.clear();
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
});

describe("أول فتح على جهاز جديد", () => {
  it("بيعمل مستخدم محلي من غير أي نداء شبكة", async () => {
    const { startAnonymousSession } = await import("./anon-entry");
    const { storedSession, isLocalSession } = await import("./auth-session");
    const { isLocalOnly } = await import("./local-only");
    const r = await startAnonymousSession();
    expect("userId" in r).toBe(true);
    const id = "userId" in r ? r.userId : "";
    expect(isLocalSession(id)).toBe(true);
    // الجلسة اتكتبت في نفس المكان اللي البرنامج بيقرا منه، فالفتحة اللي بعدها بتفتح على طول.
    expect(storedSession()?.user?.id).toBe(id);
    // والوضع المحلي اتثبّت: مفيش محاولة إرسال بعد كده.
    expect(isLocalOnly()).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
