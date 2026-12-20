import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **مفيش «بانتظار الإرسال» في البرنامج المحلي** (٢٠ ديسمبر ٢٠٢٦، مينا: شارة «هتتبعت لوحدها» على
 * مستندات في برنامج محلي بالكامل).
 *
 * الشركة ذات المستخدم الواحد مفيش فيها إرسال خالص — كل مستند محفوظ نهائي ورقمه نهائي. الحكم بقى
 * على الوضع (`isLocalOnly`) مش على علامة الصف: الصفوف القديمة اللي في الطابور من قبل التحول ما
 * اتعلمتش `local`، فكانت بتطلع بشارة إرسال وكلام عن رقم هييجي بعدين.
 */
const LIST = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoices.tsx"), "utf8");

describe("شاشة الفواتير في الوضع المحلي", () => {
  it("كارت الانتظار ما بيترسمش خالص", () => {
    expect(LIST).toContain('"pending" in inv && !isLocalOnly() && !localIds.has(inv.id)');
  });

  it("ونصوص الطابور ما بتظهرش على المستند", () => {
    expect(LIST).not.toMatch(/هتتبعت لوحدها\}/);
    expect(LIST).toContain('t("ستُرسل وتأخذ رقمها تلقائيا عند عودة الإنترنت")');
    // النصين فضلوا للوضع اللي فيه سيرفر فعلاً، بس مش بيتنفذوا في المحلي.
    expect(LIST).toContain("!isLocalOnly()");
  });
});
