import { describe, expect, it } from "vitest";
import { seedDecision } from "./return-lines";

/**
 * **تعمير شاشة المرتجع من الفاتورة الأصلية** (٢٤ ديسمبر ٢٠٢٦، vc271): قبل الإصلاح كان أول محاولة
 * بتقفل الباب، فأول نسخة بلا بنود كانت بتخلّي الشاشة فاضية للأبد.
 */
const line = (pid: string, qty: number, price = 10) =>
  ({ product_id: pid, product_name: pid, qty, price, discount: 0, unit: "", unit_factor: 1, total: qty * price }) as never;

describe("قرار التعمير", () => {
  it("أول محاولة والفاتورة لسه بلا بنود ⇒ «استنى»، مش «خلاص»", () => {
    expect(seedDecision([], null, [])).toBe("wait");
  });

  it("وبعدين البنود توصل ⇒ بيعمّر (نفس الشاشة اللي كانت فاضية)", () => {
    expect(seedDecision([], null, [line("a", 3), line("b", 2)])).toBe("seed");
  });

  it("نسخة أوفى وصلت بعد ما عمّرنا بنود أقل ⇒ بيعيد التعمير", () => {
    const seeded = [line("a", 3)];
    expect(seedDecision(seeded, seeded, [line("a", 3), line("b", 2), line("c", 5), line("d", 1)])).toBe("seed");
  });

  it("الشاشة فيها شغل بإيده ⇒ ما بيلمسهاش", () => {
    expect(seedDecision([line("a", 1)], [line("a", 3)], [line("a", 3), line("b", 2)])).toBe("keep");
  });

  it("عمّرناها خلاص ولسه نفس البنود ⇒ ما بيعيدش التعمير", () => {
    const seeded = [line("a", 3), line("b", 2)];
    expect(seedDecision(seeded, seeded, [line("a", 3), line("b", 2)])).toBe("keep");
  });
});
