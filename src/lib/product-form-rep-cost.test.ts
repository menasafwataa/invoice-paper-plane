import { describe, expect, it } from "vitest";
import { unchangedProduct, type ProductPayload } from "./product-form";

/**
 * **تعديل صنف من مندوب: التكلفة ما تتمسحش، والتعديل الفاضي ما يتسجلش** (٢٢ ديسمبر ٢٠٢٦).
 *
 * المندوب ما بيشوفش خانة التكلفة وعمودها مش بينزل على جهازه، فالحفظ بقى **ما يبعتش** `cost_price`
 * خالص (٩d99bac) عشان ما يمسحش تكلفة الصنف. بس المقارنة «الفورم زي الصنف؟» لسه بتقارن التكلفة
 * بقيمة مش موجودة، فأي مندوب يدوس «حفظ» على صنف ما غيّرش فيه حاجة بيقعد في الطابور شغل مالهوش لزوم.
 *
 * القاعدة: التكلفة تتحسب في المقارنة **بس لما تكون جوه الحفظ**.
 */
const existing = {
  name: "صنف",
  code: "P1",
  unit: "قطعة",
  cost_price: 50,
  sale_price: 100,
  qty: 10,
  min_qty: 2,
  unit2_name: null,
  unit2_factor: null,
  unit2_price: null,
  category_id: null,
};

const base = {
  name: "صنف",
  code: "P1",
  unit: "قطعة",
  sale_price: 100,
  qty: 10,
  min_qty: 2,
  unit2_name: null,
  unit2_factor: null,
  unit2_price: null,
  category_id: null,
};

describe("حفظ صنف من مندوب مش شايف التكلفة", () => {
  it("صنف ما اتغيرش فيه حاجة = مفيش شغل في الطابور (التكلفة مش جوه الحفظ)", () => {
    const payload = { ...base } as unknown as ProductPayload;
    expect(unchangedProduct(existing, payload)).toBe(true);
  });

  it("لو التكلفة جوه الحفظ ومساوية، برضه مفيش تغيير", () => {
    const payload = { ...base, cost_price: 50 } as ProductPayload;
    expect(unchangedProduct(existing, payload)).toBe(true);
  });

  it("لو التكلفة جوه الحفظ واتغيرت، يبقى ده تغيير حقيقي", () => {
    const payload = { ...base, cost_price: 60 } as ProductPayload;
    expect(unchangedProduct(existing, payload)).toBe(false);
  });

  it("تغيير اسم حقيقي من مندوب بيفضل تغيير، والتكلفة ما بتتحسبش", () => {
    const payload = { ...base, name: "صنف تاني" } as unknown as ProductPayload;
    expect(unchangedProduct(existing, payload)).toBe(false);
  });
});
