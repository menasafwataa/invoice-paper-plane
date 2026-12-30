import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { accountLines } from "./share";
import { balanceAfterFor, paidShownFor, remainingShownFor } from "./paid-shown";
import type { Invoice } from "./types";

/**
 * **بلوك حساب الفاتورة لازم يقفل، وكل رقم فيه = كشف الحساب** (٣٠ ديسمبر ٢٠٢٦، البوابة على ٤٦٦).
 *
 * الحالتين اللي قاسهم الأب من الورق المطبوع:
 *  - ق-06307 (شنودة لويز، ١٨/٠٢): سابق ١٬٣١٠ · فاتورة ٢٬٠٣٠ · إجمالي ٣٬٣٤٠ · مدفوع ١٬٥٠٠ · باقي ٥٣٠
 *    · رصيد بعد الفاتورة ١٬٨٤٠. (كان بيطبع مدفوع ٢٬٠٣٠ وباقي ٠ ورصيد ٣٩٬٨١٠ علينا.)
 *  - CR-10722 (وحيد اولاد نصير، ١٦/١٢): سابق ٦٥٠ · فاتورة ٢٬٨٧٠ · إجمالي ٣٬٥٢٠ · مدفوع ١٬٥٢٠
 *    · باقي ١٬٣٥٠ · رصيد بعد الفاتورة ٢٬٠٠٠ — وده رقم الكشف.
 */
describe("paidShownFor: المدفوع = الإجمالي − أثر المستند", () => {
  it("ق-06307: أثر ٥٣٠ على إجمالي ٢٬٠٣٠ ⇒ مدفوع ١٬٥٠٠", () => {
    expect(paidShownFor({ isReturn: false, total: 2030, effect: 530, fallbackPaid: 0 })).toBe(1500);
  });

  it("CR-10722: أثر ١٬٣٥٠ على إجمالي ٢٬٨٧٠ ⇒ مدفوع ١٬٥٢٠", () => {
    expect(paidShownFor({ isReturn: false, total: 2870, effect: 1350, fallbackPaid: 0 })).toBe(1520);
  });

  it("دفع أكتر من الإجمالي: أثر سالب ⇒ المدفوع أكبر من الإجمالي", () => {
    expect(paidShownFor({ isReturn: false, total: 1000, effect: -200, fallbackPaid: 0 })).toBe(1200);
  });

  it("مفيش أثر: بيرجع للمخزّن، وبعده للمدفوع من الصف", () => {
    expect(paidShownFor({ isReturn: false, total: 1000, effect: null, storedPaid: 250, fallbackPaid: 0 })).toBe(250);
    expect(paidShownFor({ isReturn: false, total: 1000, effect: null, storedPaid: null, fallbackPaid: 90 })).toBe(90);
  });

  it("المرتجع مالهوش مدفوع", () => {
    expect(paidShownFor({ isReturn: true, total: 200, effect: -200, fallbackPaid: 50 })).toBe(0);
  });
});

describe("remainingShownFor / balanceAfterFor", () => {
  it("الباقي = الأثر، والرصيد بعد المستند = السابق + الأثر", () => {
    expect(remainingShownFor({ isReturn: false, effect: 530, total: 2030, paid: 1500 })).toBe(530);
    expect(balanceAfterFor({ previous: 1310, effect: 530 })).toBe(1840);
  });

  it("CR-10722: ٦٥٠ + ١٬٣٥٠ = ٢٬٠٠٠ (رقم الكشف)", () => {
    expect(balanceAfterFor({ previous: 650, effect: 1350 })).toBe(2000);
  });

  it("الزيادة المدفوعة مابتخليش الباقي سالب", () => {
    expect(remainingShownFor({ isReturn: false, effect: -200, total: 1000, paid: 1200 })).toBe(0);
  });

  it("مفيش أثر ولا مخزّن: الباقي = الإجمالي − المدفوع", () => {
    expect(remainingShownFor({ isReturn: false, effect: null, storedRemaining: null, total: 1000, paid: 400 })).toBe(600);
  });
});

describe("الورق: البلوك بيقفل حسابيًا", () => {
  const money = (n: number | string | null | undefined) => String(Number(n) || 0);
  const side = () => "";
  const inv = (over: Partial<Invoice> = {}) =>
    ({
      id: "inv-1",
      number: "ق-06307",
      invoice_type: "credit_sale",
      party_id: "c1",
      party_name: "شنودة لويز",
      subtotal: 2030,
      discount: 0,
      total: 2030,
      paid_amount: 1500,
      notes: null,
      created_at: "2026-02-17T22:00:00+00:00",
      ...over,
    }) as unknown as Invoice;

  /**
   * **حكم مينا (٣٠ ديسمبر ٢٠٢٦): كشف الحساب هو الحقيقة.**
   *
   * ق-06307: إجمالي ٢٬٠٣٠ · مدفوع على المستند ١٬٥٠٠ · أثر ٥٣٠ · **باقي الحساب ٠** (العميل مخالص —
   * القايمة والكشف بيقولوا ٠). فالورق بيطبع: مدفوع ١٬٥٠٠ · **مسدَّد من حساب العميل ٥٣٠** · باقي ٠،
   * وآخر سطر **رصيد الحساب الحالي ٠** (كان ١٬٨٤٠ «بعد الفاتورة»).
   */
  it("ق-06307: الباقي = باقي الحساب (٠)، والـ٥٣٠ ليها سطرها «مسدَّد من حساب العميل»", () => {
    const bal = { previous: 1310, effect: 530, remaining: 0, current: -39810, closing: 0 } as never;
    const lines = accountLines(inv(), bal, money, side);
    const get = (label: string) => Number(lines.find((l) => l.label.includes(label))!.value);
    expect(get("الحساب السابق")).toBe(1310);
    expect(get("إجمالي الفاتورة")).toBe(2030);
    expect(get("الإجمالي")).toBe(3340);
    expect(get("المدفوع")).toBe(1500);
    expect(get("مسدَّد من حساب العميل")).toBe(530);
    expect(get("الباقي من الفاتورة")).toBe(0);
    expect(get("رصيد الحساب الحالي")).toBe(0);
    expect(get("المدفوع") + get("مسدَّد من حساب العميل") + get("الباقي من الفاتورة")).toBe(2030);
  });

  it("CR-10722: ٣٬٥٢٠ − ١٬٥٢٠ = ٢٬٠٠٠ = الكشف", () => {
    const bal = { previous: 650, effect: 1350, remaining: 1350, current: 2000, closing: 2000 } as never;
    const lines = accountLines(inv({ total: 2870, subtotal: 2870, paid_amount: 1520 }), bal, money, side);
    const get = (label: string) => Number(lines.find((l) => l.label.includes(label))!.value);
    expect(get("المدفوع")).toBe(1520);
    expect(get("الباقي من الفاتورة")).toBe(1350);
    expect(get("رصيد الحساب الحالي")).toBe(2000); // آخر سطر في الكشف
    expect(get("المدفوع") + get("الباقي من الفاتورة")).toBe(2870);
  });
});

/**
 * **الشاشة والورق من نفس الدالة** (٣٠ ديسمبر ٢٠٢٦، البوابة على ١٫٩٫٤٦٧): الورق اتصلح والشاشة فضلت
 * على `bal.remaining` (مقصوص على صفر بعد توزيع السندات) و`bal.current` (رصيد النهاردة). نفس
 * الفاتورتين: الشاشة قالت «باقي ٠ · رصيد ‎−٣٩٬٨١٠» والورق قال «٥٣٠ · ١٬٨٤٠».
 */
describe("شاشة الفاتورة: الباقي والرصيد من دالة الورق", () => {
  it("ق-06307: الشاشة تقرا ٥٣٠ و١٬٨٤٠ مش ٠ و‎−٣٩٬٨١٠", () => {
    const remaining = remainingShownFor({ isReturn: false, effect: 530, storedRemaining: 0, total: 2030, paid: 1500 });
    const current = balanceAfterFor({ previous: 1310, effect: 530, storedCurrent: -39810 });
    expect(remaining).toBe(530);
    expect(current).toBe(1840);
  });

  it("CR-10722: الشاشة تقرا ١٬٣٥٠ و٢٬٠٠٠", () => {
    const remaining = remainingShownFor({ isReturn: false, effect: 1350, storedRemaining: 0, total: 2870, paid: 1520 });
    const current = balanceAfterFor({ previous: 650, effect: 1350, storedCurrent: 2000 });
    expect(remaining).toBe(1350);
    expect(current).toBe(2000);
  });

  it("الشاشة بتستخدم الدالتين مش bal.remaining وbal.current", () => {
    const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");
    const lines = src.split("\n");
    const at = (needle: string) => lines.findIndex((l) => l.includes(needle));
    const iRem = at('t("الباقي من الفاتورة:")');
    expect(iRem).toBeGreaterThan(-1);
    expect(lines[iRem]).toContain("remainingForBlock");
    const iCur = at('t("الرصيد بعد الفاتورة:")');
    expect(iCur).toBeGreaterThan(-1);
    const block = lines.slice(iCur, iCur + 3).join("\n");
    expect(block).toContain("currentForBlock");
  });
});
