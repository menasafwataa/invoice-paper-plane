import { afterEach, describe, expect, it, vi } from "vitest";
import { openLinkSafely } from "./open-link";

/**
 * **زرار بيقول حاجة وما بيعملش حاجة** (٢٧ ديسمبر ٢٠٢٦): صفوف التحميل والسوشيال في «عن البرنامج» كانت
 * بتنادي `openExternal`، و`window.open` بترجّع `null` لما المتصفح يمنع النافذة — والنتيجة صف ميت من
 * غير أي كلمة. الدالة دي بترجّع النتيجة صريحة، والشاشة بتقول وتنسخ الرابط.
 */
describe("فتح رابط خارجي", () => {
  const realOpen = window.open;
  afterEach(() => {
    window.open = realOpen;
  });

  it("نافذة اتمنعت (popup blocker) ⇒ false", () => {
    window.open = vi.fn(() => null) as unknown as typeof window.open;
    expect(openLinkSafely("https://www.tiktok.com/@x")).toBe(false);
  });

  it("نافذة اتفتحت ⇒ true، والـopener بيتصفّر", () => {
    const win = { opener: {} as unknown } as unknown as Window;
    window.open = vi.fn(() => win) as unknown as typeof window.open;
    expect(openLinkSafely("https://example.com")).toBe(true);
    expect(win.opener).toBeNull();
  });

  it("لو window.open رمت استثناء ⇒ false مش انفجار", () => {
    window.open = vi.fn(() => {
      throw new Error("blocked");
    }) as unknown as typeof window.open;
    expect(openLinkSafely("https://example.com")).toBe(false);
  });

  it("رابط فاضي ما بيفتحش نافذة أصلًا", () => {
    const spy = vi.fn(() => null);
    window.open = spy as unknown as typeof window.open;
    expect(openLinkSafely("")).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });
});
