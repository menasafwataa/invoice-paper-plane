import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HOME_SALE_TYPES, balanceTileSide } from "./home-tiles";
import { stripComments } from "@/test/strip-comments";

/**
 * الأرقام الأربعة على الرئيسية: مينا بصّ عليها وقال «حاسسها مش مظبوطة».
 *
 * السبب الأول مكانش في الحساب، كان في القراءة:
 *  1. كارت الرصيد كان بيطبع الرقم بإشارته: «مستحقات العملاء −42,738.21». سالب تحت اسم «مستحقات»
 *     بيتقري غلط — والصح «علينا 42,738.21» زي شاشة العملاء بالحرف.
 *  2. كارت «بيع الشهر» بيفتح ليستة من غير مرتجع البيع، والكارت نفسه صافي بعد المرتجعات، فالليسته
 *     كانت بتقرا أعلى من الكارت على نفس الشهر.
 */
const INDEX = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/index.tsx"), "utf8");

describe("كارت الرصيد على الرئيسية", () => {
  it("بيعرض الرقم موجب ومعاه كلمة: مش رقم بالسالب", () => {
    // الأرقام اللي مينا شافها بالحرف.
    expect(balanceTileSide(-42_738.21, false, "customer")).toEqual({ value: 42_738.21, after: "لهم" });
    expect(balanceTileSide(-239_591.28, false, "supplier")).toEqual({ value: 239_591.28, after: "لنا" });
    // والاتجاه التاني زي شاشة العملاء: موجب للعميل «لنا»، وموجب للمورد «علينا».
    expect(balanceTileSide(5_000, false, "customer")).toEqual({ value: 5_000, after: "لنا" });
    expect(balanceTileSide(5_000, false, "supplier")).toEqual({ value: 5_000, after: "علينا" });
  });

  it("الصفر من غير كلمة، والناقص «—» من غير كلمة", () => {
    expect(balanceTileSide(0, false, "customer")).toEqual({ value: 0, after: "" });
    expect(balanceTileSide(-42_738.21, true, "customer")).toEqual({ value: "—", after: "" });
  });

  it("الشاشة بتستخدمه للكارتين، مش الرقم الخام", () => {
    expect(INDEX).toContain('balanceTileSide(customerSide.net, partiesMissing, "customer")');
    expect(INDEX).toContain('balanceTileSide(supplierSide.net, partiesMissing, "supplier")');
    expect(stripComments(INDEX)).not.toContain("balanceTile(customerSide.net, partiesMissing)");
    expect(stripComments(INDEX)).not.toContain("balanceTile(supplierSide.net, partiesMissing)");
  });
});

describe("كارت المبيعات والليستة اللي بيفتحها", () => {
  it("أنواع الفواتير فيها مرتجع البيع، عشان الكارت والليستة رقم واحد", () => {
    expect(HOME_SALE_TYPES.split(",")).toEqual(["cash_sale", "credit_sale", "sale_return"]);
  });

  it("الكارتين بيفتحوا الليستة بنفس الأنواع دي", () => {
    // قبل كده كان مكتوب في الشاشة "cash_sale,credit_sale" — من غير المرتجعات.
    expect(INDEX).toContain("types: HOME_SALE_TYPES");
    expect(stripComments(INDEX)).not.toContain('const saleTypes = "cash_sale,credit_sale";');
  });
});
