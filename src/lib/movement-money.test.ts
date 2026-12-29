import { describe, expect, it } from "vitest";
import { movementMoney, movementMoneyTotal } from "./movement-money";

/**
 * **ورقة فيها ٣ حركات: مجموع عمود القيمة = مجموع الشاشة** (٢٩ ديسمبر ٢٠٢٦، قرار مينا).
 *
 * الشاشة بتعرض جنب كل حركة `delta × التكلفة`، والورق/الواتساب بقوا بياخدوا نفس الرقم من نفس الدالة.
 * التست بيثبت إن العمود والمجموع بيتحسبوا بنفس المعادلة اللي الشاشة بتحسبها.
 */
describe("قيمة الحركة على الورق", () => {
  const cost = 72;

  it("٣ حركات: كل صف = delta × التكلفة، والمجموع = مجموع الشاشة", () => {
    const deltas = [5, -2, 12.5];
    // الشاشة: moneyWithCurrency(delta × itemCost) — نفس الضرب بالحرف.
    const screen = deltas.map((d) => Math.round(d * cost * 100) / 100);
    const sheet = deltas.map((d) => movementMoney(d, cost));
    expect(sheet).toEqual(screen);
    expect(movementMoneyTotal(deltas, cost)).toBe(1116); // 360 − 144 + 900
    expect(movementMoneyTotal(deltas, cost)).toBe(Math.round(screen.reduce((s, v) => s + v, 0) * 100) / 100);
  });

  it("تكلفة مش معروفة: مفيش قيمة، مش صفر مضلّل", () => {
    expect(movementMoney(5, 0)).toBe(0);
    expect(movementMoney(5, null as unknown as number)).toBe(0);
    expect(movementMoneyTotal([5, -2], 0)).toBe(0);
  });

  it("حركة صفرية أو كمية غير رقمية ما بتضيفش قيمة", () => {
    expect(movementMoney(0, 72)).toBe(0);
    expect(movementMoney(Number.NaN, 72)).toBe(0);
    expect(movementMoneyTotal([0, 1], 72)).toBe(72);
  });

  it("الكسور بتتقرّب لقرشين قبل الجمع زي الشاشة", () => {
    // 0.333 × 72 = 23.976 ⇒ 23.98 على الشاشة، ومجموع تلاتة = 71.94
    expect(movementMoney(0.333, 72)).toBe(23.98);
    expect(movementMoneyTotal([0.333, 0.333, 0.333], 72)).toBe(71.94);
  });
});
