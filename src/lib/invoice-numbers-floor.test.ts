import { beforeEach, describe, expect, it } from "vitest";
import { raiseNumberFloor, takeInvoiceNumber } from "./invoice-numbers";

/**
 * **رقم المستند بعد الاسترجاع** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: مرتجع جديد خد `00005` وهو نفس رقم
 * مرتجع مسترجع). العدّاد على الجهاز كان صفر، والاسترجاع بيكتب المستندات بس — فالرقم الجديد اصطدم
 * برقم موجود. الأرضية بقت ترفع من أقصى رقم في البيانات.
 */
const USER = "u-numbers-floor";

beforeEach(() => {
  localStorage.clear();
});

describe("أرقام المستندات بعد الاسترجاع", () => {
  it("الرقم الجاي = أقصى رقم مسترجع + ١", () => {
    raiseNumberFloor(USER, ["00005", "RC-00002", "00003", null]);
    const next = takeInvoiceNumber(USER, "sale_return");
    expect(next).toContain("00006");
  });

  it("العدّاد المخزّن لو أعلى من البيانات، الأعلى هو اللي يحكم", () => {
    raiseNumberFloor(USER, ["00005"]);
    expect(takeInvoiceNumber(USER, "credit_sale")).toContain("00006");
    raiseNumberFloor(USER, ["00002"]);
    expect(takeInvoiceNumber(USER, "credit_sale")).toContain("00007");
  });
});
