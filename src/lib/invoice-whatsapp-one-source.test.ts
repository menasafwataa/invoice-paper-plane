import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * **زرار «واتساب» بيبعت نفس رقم الورق** (٢٩ ديسمبر ٢٠٢٦).
 *
 * شاشة الفاتورة فيها أربع مخارج للعميل: الطباعة · مشاركة PDF · PDF واتساب · واتساب. التلاتة الأولى
 * بتبني من `balanceForPaper()` (`pb.inv` + `pb.bal`)، والرابعة كانت بتاخد الصف الخام والرصيد اللي
 * على الشاشة. ففاتورة باسم مكتوب بلا صف عميل (والاسم بيطابق عميل واحد) الورق بيطبع معاها
 * «الحساب السابق» و«رصيد الحساب بعد الفاتورة»، والرسالة بتسيب السطرين — والعميل بياخد رسالة بحساب
 * ناقص في نفس اللحظة اللي بياخد فيها ورقة كاملة.
 */
const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");

describe("مشاركة الفاتورة على واتساب", () => {
  it("الزرار بيمر على نفس مصدر الورق", () => {
    const fn = src.slice(src.indexOf("const whatsapp = async () => {"));
    const body = fn.slice(0, fn.indexOf("\n  };"));
    expect(body).toContain("await balanceForPaper()");
    expect(body).toContain("invoiceText(pb.inv, settings, pb.bal, localCopyNote)");
  });

  it("الطريقة القديمة (الصف الخام) ما رجعتش", () => {
    expect(src).not.toContain("openWhatsapp(invoiceText(invoice, settings, bal)");
    expect(src).toContain("onClick={() => void whatsapp()}");
  });

  it("حارس البنود الناقصة فضل على الزرار", () => {
    const fn = src.slice(src.indexOf("const whatsapp = async () => {"));
    const body = fn.slice(0, fn.indexOf("\n  };"));
    expect(body).toContain("needLines()");
  });
});
