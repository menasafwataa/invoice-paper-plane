import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stockAllocation, transferAvailable } from "./warehouse-stock";

/**
 * الجرد بيخفّض `products.qty` وبيسيب صفوف المخازن على أرقامها القديمة (الفرق «من غير مخزن»).
 * النتيجة كانت رقمين للمخزون: الشاشة تجمع ٥٨ + ٤٢ = ١٠٠ والمخزون الحقيقي ٩٠، والمندوب يقدر
 * يحوّل كمية أكبر من اللي موجود فعلًا.
 */
const product = (qty: number) => ({ id: "p1", qty, cost_price: 10 });

describe("فرق المخازن عن المخزون الحقيقي", () => {
  it("جرد ١٠٠ → ٩٠ وصفوف المخازن ٥٨ + ٤٢: الفرق −١٠ ظاهر", () => {
    const a = stockAllocation(
      [product(90)],
      [
        { product_id: "p1", qty: 58 },
        { product_id: "p1", qty: 42 },
      ],
    );
    expect(a.lines).toEqual([{ product_id: "p1", qty: -10 }]);
    expect(a.over).toBe(true);
    expect(a.value).toBe(-100);
    expect(a.truthQty).toBe(90);
    expect(a.allocatedQty).toBe(100);
  });

  it("بضاعة مش في أي مخزن: الفرق بالموجب", () => {
    const a = stockAllocation([product(100)], [{ product_id: "p1", qty: 90 }]);
    expect(a.lines).toEqual([{ product_id: "p1", qty: 10 }]);
    expect(a.over).toBe(false);
  });

  it("مطابق: مفيش سطر", () => {
    const a = stockAllocation([product(90)], [{ product_id: "p1", qty: 90 }]);
    expect(a.lines).toEqual([]);
    expect(a.truthQty).toBe(a.allocatedQty);
  });
});

describe("التحويل بيتحقق من المخزون الحقيقي", () => {
  it("٩٠ حقيقية، w1 = ٥٨، w2 = ٤٢: تحويل ٥٠ من w1 مرفوض (المتاح ٤٨)", () => {
    const available = transferAvailable(90, 58, 42);
    expect(available).toBe(48);
    expect(50 > available).toBe(true);
  });

  it("بعد التحويل الكمية الحقيقية ما بتتغيرش", () => {
    const available = transferAvailable(90, 58, 42);
    const w1 = 58 - available;
    const w2 = 42 + available;
    expect(w1 + w2).toBe(100); // الصفوف زي ما هي، والفرق هو اللي بيظهر في سطر «غير مخصّص»
    expect(stockAllocation([product(90)], [{ product_id: "p1", qty: w1 }, { product_id: "p1", qty: w2 }]).truthQty).toBe(90);
  });

  it("مخازن مطابقة للحقيقة: المتاح هو اللي في المخزن", () => {
    expect(transferAvailable(90, 58, 32)).toBe(58);
  });

  it("مفيش حقيقة معروفة أو المخزن فاضي: صفر", () => {
    expect(transferAvailable(0, 58, 42)).toBe(0);
    expect(transferAvailable(90, 0, 42)).toBe(0);
  });
});

const SCREEN = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/warehouses.tsx"), "utf8");

describe("شاشة المخازن", () => {
  it("بتعرض سطر «غير مخصّص لمخزن» وتحسب المتاح من الحقيقة", () => {
    expect(SCREEN).toContain('t("غير مخصّص لمخزن")');
    expect(SCREEN).toContain("stockAllocation(products, stock)");
    expect(SCREEN).toContain("transferAvailable(");
  });
});
