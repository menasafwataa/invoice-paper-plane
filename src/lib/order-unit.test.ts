import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";
import { unitFactorFor } from "./types";

/**
 * **الطلبية بالوحدة اللي العميل طلبها** (٢٩ ديسمبر ٢٠٢٦، قرار مينا).
 *
 * سطر الطلبية كان `unit_factor: 1` دايمًا، فالعميل اللي بيطلب «٣ كراتين» من اللينك كانت بتتحول
 * لفاتورة **٣ قطع** — رقم غلط بيتحفظ في شغله. السطر بقى بيحمل وحدته ومعاملها، والتحويل للفاتورة
 * بيقرا المعامل من السطر، وإلا من اسم الوحدة على الصنف (الطلبيات القديمة: قطعة زي ما هي).
 */
const ORDERS = stripComments(readFileSync(resolve(process.cwd(), "src/routes/_authenticated/orders.tsx"), "utf8"));

const carton = { id: "p1", name: "شاي", unit: "قطعة", unit2_name: "كرتونة", unit2_factor: 12, unit2_price: 240 } as never;

describe("الطلبية: الوحدة والمعامل", () => {
  it("سطر الطلبية بياخد معامل وحدته مش ١ ثابت", () => {
    expect(ORDERS).toContain("unitSwitchLine(");
    expect(ORDERS).toContain("unit_factor: toFactor");
  });

  it("التحويل للفاتورة بيقرا المعامل من السطر، وإلا من اسم الوحدة", () => {
    expect(unitFactorFor(carton, "كرتونة")).toBe(12);
    expect(unitFactorFor(carton, "قطعة")).toBe(1);
    expect(unitFactorFor(carton, null)).toBe(1);
    expect(unitFactorFor(null, "كرتونة")).toBe(1);
  });

  it("٣ كراتين × ١٢ = ٣٦ قطعة، والسعر زي ما اتكتب", () => {
    const factor = unitFactorFor(carton, "كرتونة");
    const line = { qty: 3, price: 240, unit_factor: factor };
    expect(line.qty * line.unit_factor).toBe(36);
    expect(line.price).toBe(240);
  });
});
