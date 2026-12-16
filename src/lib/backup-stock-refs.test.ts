import { describe, expect, it } from "vitest";
import { remapIds } from "./backup-remap";

/**
 * سجل المخزون لازم يتحرّك مع الأصناف والمخازن في أي استرجاع.
 *
 * `remapIds` بيدي كل صف id جديد في حساب جديد (الـids عالمية، فبدون كده الاسترجاع ما بيكتبش حاجة).
 * `stock_movements.product_id` مفتاح أجنبي مش null على `products` — لو ما اتحرّكش مع الصنف، السطور
 * بتشاور على صنف مش موجود في الحساب الجديد، والاسترجاع بيفشل أو بيرمي السطور. وده بيخلي «الاسترجاع
 * على تركيب نضيف» مش مضمون (م١، ١٦ ديسمبر ٢٠٢٦).
 */
describe("إعادة ترقيم سجل المخزون", () => {
  it("product_id وwarehouse_id بيتحركوا مع الأصناف والمخازن", () => {
    const file = {
      products: [{ id: "p1", name: "بطاطس" }],
      warehouses: [{ id: "w1", name: "الرئيسي" }],
      stock_movements: [{ id: "m1", product_id: "p1", warehouse_id: "w1", delta: 5 }],
    };
    const out = remapIds(file).data as Record<string, Array<Record<string, unknown>>>;
    const product = out["products"]![0]!["id"];
    const warehouse = out["warehouses"]![0]!["id"];
    expect(out["stock_movements"]![0]!["product_id"]).toBe(product);
    expect(out["stock_movements"]![0]!["warehouse_id"]).toBe(warehouse);
  });

  it("سطر في السجل بيشاور على صنف مش في الملف بيفضل زي ما هو", () => {
    const file = { products: [{ id: "p1" }], stock_movements: [{ id: "m1", product_id: "other", delta: 1 }] };
    const out = remapIds(file).data as Record<string, Array<Record<string, unknown>>>;
    expect(out["stock_movements"]![0]!["product_id"]).toBe("other");
  });
});
