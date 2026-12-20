import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SCREEN = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

/**
 * مرتجع الشراء بيتعامل مع **مورد**، والنص كان ثابت على «العميل» في النوعين (٢٠ ديسمبر ٢٠٢٦).
 */
describe("نص «ردّ الكاش» حسب نوع المرتجع", () => {
  const block = SCREEN.slice(SCREEN.indexOf('{type === "purchase_return" ? t("ردّ الكاش للمورد'), SCREEN.indexOf('{type === "purchase_return" ? t("ردّ الكاش للمورد') + 900);

  it("مرتجع شراء ⇒ «المورد»", () => {
    expect(SCREEN).toContain('type === "purchase_return" ? t("ردّ الكاش للمورد من الخزنة") : t("ردّ الكاش للعميل من الخزنة")');
    expect(SCREEN).toContain('t("لو سايبه من غير علامة، المبلغ بيتسجل إشعار دائن على حساب المورد.")');
  });

  it("مرتجع بيع ⇒ «العميل» زي ما كان", () => {
    expect(SCREEN).toContain('t("ردّ الكاش للعميل من الخزنة")');
    expect(SCREEN).toContain('t("لو سايبه من غير علامة، المبلغ بيتسجل إشعار دائن على حساب العميل.")');
  });

  it("مفيش نص واحد بيخدم النوعين", () => {
    expect(block).toContain("purchase_return");
  });
});
