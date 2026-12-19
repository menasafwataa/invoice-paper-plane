import { describe, expect, it } from "vitest";
import { parseVoiceOrder } from "./voice-order";

const parties = [
  { id: "p1", name: "أحمد" },
  { id: "p2", name: "محمود" },
  { id: "p3", name: "أحمد سيد" },
];
const products = [
  { id: "x1", name: "شاي العروسة 250 جم" },
  { id: "x2", name: "سكر ١ كجم" },
];

describe("voice order", () => {
  it("reads a customer and a quantity in Arabic digits", () => {
    const order = parseVoiceOrder("فاتورة لأحمد ٣ شاي", { parties, products });
    expect(order.customerId).toBe("p1");
    expect(order.items).toEqual([{ productId: "x1", name: "شاي العروسة 250 جم", qty: 3 }]);
    expect(order.unmatched).toEqual([]);
  });

  it("reads payment type and two items joined by و", () => {
    const order = parseVoiceOrder("بيع نقدي لمحمود ٢ سكر و١ شاي", { parties, products });
    expect(order.payment).toBe("cash");
    expect(order.customerId).toBe("p2");
    // بالترتيب اللي اتقال: سكر الأول وبعده شاي.
    expect(order.items.map((i) => [i.productId, i.qty])).toEqual([
      ["x2", 2],
      ["x1", 1],
    ]);
  });

  it("prefers the longer customer name", () => {
    const order = parseVoiceOrder("فاتورة آجل لأحمد سيد شاي", { parties, products });
    expect(order.payment).toBe("credit");
    expect(order.customerId).toBe("p3");
    expect(order.items[0]?.qty).toBe(1);
  });

  it("reads spoken numbers and a quantity after the item", () => {
    expect(parseVoiceOrder("لأحمد تلاتة شاي", { parties, products }).items[0]?.qty).toBe(3);
    expect(parseVoiceOrder("شاي ٥", { parties, products }).items[0]?.qty).toBe(5);
  });

  it("works with no customer at all", () => {
    const order = parseVoiceOrder("٢ شاي", { parties, products });
    expect(order.customerId).toBeNull();
    expect(order.items[0]?.qty).toBe(2);
  });

  it("reports an item that is not in the catalog instead of dropping it", () => {
    const order = parseVoiceOrder("فاتورة لأحمد ٣ شوكولاتة", { parties, products });
    expect(order.customerId).toBe("p1");
    expect(order.items).toEqual([]);
    expect(order.unmatched).toEqual(["شوكولاتة"]);
  });

  it("returns nothing for a sentence with no order in it", () => {
    const order = parseVoiceOrder("فاتورة", { parties, products });
    expect(order).toEqual({
      customerId: null,
      customerName: null,
      payment: null,
      items: [],
      unmatched: [],
    });
  });
});

/**
 * العلامة العشرية في الأمر الصوتي (١٩ ديسمبر ٢٠٢٦): `normalizeSpeech` كانت بتشيل النقطة مع الترقيم،
 * فـ«١٫٢٥ شاي» تبقى ٢٥ شاي بسعر ١٠٠ = ٢٥٠٠ بدل ١٢٥. و«1.5» كانت تبقى ٥، و«١٫٥» تبقى ١.
 */
describe("الأرقام العشرية في الأمر الصوتي", () => {
  it("«1.25» = ١٫٢٥ مش ٢٥", () => {
    const order = parseVoiceOrder("فاتورة لأحمد 1.25 شاي", { parties, products });
    expect(order.items).toEqual([{ productId: "x1", name: "شاي العروسة 250 جم", qty: 1.25 }]);
  });

  it("«١٫٥» بالفاصلة العشرية العربية = ١٫٥ مش ١", () => {
    const order = parseVoiceOrder("فاتورة لأحمد ١٫٥ شاي", { parties, products });
    expect(order.items).toEqual([{ productId: "x1", name: "شاي العروسة 250 جم", qty: 1.5 }]);
  });

  it("«1,5» بفاصلة = ١٫٥", () => {
    const order = parseVoiceOrder("فاتورة لأحمد 1,5 شاي", { parties, products });
    expect(order.items).toEqual([{ productId: "x1", name: "شاي العروسة 250 جم", qty: 1.5 }]);
  });

  it("النقطة في آخر الجملة مش بتتحوّل رقم: «٣ شاي.» = ٣", () => {
    const order = parseVoiceOrder("فاتورة لأحمد ٣ شاي.", { parties, products });
    expect(order.items).toEqual([{ productId: "x1", name: "شاي العروسة 250 جم", qty: 3 }]);
  });
});
