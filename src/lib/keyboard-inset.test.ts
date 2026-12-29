import { describe, expect, it } from "vitest";
import { keyboardInset } from "./keyboard-inset";

/**
 * ٤٣٨: الشيت العائم كان بيتحط عند `bottom-0`، والكيبورد على أندرويد ١٥ بيغطي آخر الشاشة من غير ما
 * يصغّر النافذة — فالعنصر موجود ومحدش شايفه. الحساب ده هو اللي بيحوّل «اللي الكيبورد غطاه» لـ`bottom`.
 */
describe("keyboardInset", () => {
  it("مفيش كيبورد ⇒ صفر، والشيت في آخر الشاشة زي الأول", () => {
    expect(keyboardInset(915, 0, 915)).toBe(0);
  });

  it("كيبورد بيغطي ٦٠٠ بكسل ⇒ الشيت يطلع فوقه بـ٦٠٠", () => {
    expect(keyboardInset(915, 0, 315)).toBe(600);
  });

  it("الصفحة مزحزحة (offsetTop) بتتحسب، مش بتتجاهل", () => {
    expect(keyboardInset(915, 120, 315)).toBe(480);
  });

  it("حركة شريط العنوان (أقل من ٨٠) مش كيبورد ⇒ صفر، عشان الشيت ما يترعش", () => {
    expect(keyboardInset(915, 0, 860)).toBe(0);
    expect(keyboardInset(915, 0, 835)).toBe(0);
  });

  it("قيم مش أرقام أو سالبة ⇒ صفر، مش bottom بالسالب", () => {
    expect(keyboardInset(Number.NaN, 0, 315)).toBe(0);
    expect(keyboardInset(915, 700, 315)).toBe(0);
  });
});
