import { describe, expect, it } from "vitest";
import { displayedBalance, type PartyBalances } from "./accounting";

/**
 * **عيب ٣٥٠: عميل جديد افتتاحي ٢٠٠ بيبان ٠** (٢٤ ديسمبر ٢٠٢٦، اتأكد على vc247).
 *
 * `withOpening` معناه إن الرقم الراجع من السيرفر شامل الافتتاحي. للعميل الجديد اللي لسه مالوش صف
 * على السيرفر، `stored` = ٠ — والافتتاحي كان بيتشال من الحساب، فالقايمة والفاتورة يقولوا ٠ والكشف
 * يقول ٢٠٠. الرقم واحد في كل الشاشات: الافتتاحي يتحسب مرة واحدة.
 */
const balances = (map: Map<string, number>, withOpening: boolean): PartyBalances => ({ map, withOpening } as unknown as PartyBalances);

describe("الافتتاحي لعميل لسه على الجهاز", () => {
  it("عميل جديد: ٢٠٠ ظاهرة في القايمة (مفيش صف على السيرفر)", () => {
    expect(displayedBalance(balances(new Map(), true), "customer", "c-new", 200, 200)).toBe(200);
  });

  it("من غير كتابة معلّقة كمان: ٢٠٠", () => {
    expect(displayedBalance(balances(new Map(), true), "customer", "c-new", 200, undefined)).toBe(200);
  });

  it("عميل عنده صف على السيرفر: الافتتاحي ما بيتحسبش مرتين", () => {
    const map = new Map([["customer:c1", 500]]);
    expect(displayedBalance(balances(map, true), "customer", "c1", 200, undefined)).toBe(500);
  });

  it("عميل عنده صف + كتابة معلّقة بتغيّر الافتتاحي: الفرق بس", () => {
    const map = new Map([["customer:c1", 500]]);
    expect(displayedBalance(balances(map, true), "customer", "c1", 200, 250)).toBe(550);
  });
});
