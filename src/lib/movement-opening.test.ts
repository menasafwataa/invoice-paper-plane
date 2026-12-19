import { describe, expect, it } from "vitest";
import { movementChain } from "./accounting";

/**
 * «الرصيد الافتتاحي» في حركة الصنف = اللي في السجل، مش رقم مشتق (٢٠ ديسمبر ٢٠٢٦).
 *
 * صنف «سكر تجربة»: «فحص الأرصدة» قال الافتتاحي **٢٠**، وشاشة «حركة الصنف» قالت **٢٣**. السبب إن
 * الشاشة كانت بتحسبه = الرصيد الحالي − الحركات، فأي حركة الرصيد بيحسبها والقايمة ما شافتهاش (سطر
 * طابور، حركة خارج الفترة، صف استيراد) بتطلع كرقم افتتاحي مخترع.
 *
 * الحارس: لما السجل فيه سطر «opening»، الرقم بيتاخد منه — نفس مصدر شاشة «فحص الأرصدة».
 */
const openingRow = { created_at: "2026-12-01T08:00:00.000Z", qty_before: 0, qty_after: 20, kind: "opening" };
const outMove = { date: "2026-12-10T08:00:00.000Z", inQty: 0, outQty: 3 };

describe("الافتتاحي في سلسلة الحركة", () => {
  it("من غير السطر المسجّل: مشتق من الحركات وبيطلع غلط (٢٣ بدل ٢٠)", () => {
    const chain = movementChain(20, [], [outMove]);
    expect(chain.opening).toBe(23);
  });

  it("بالسطر المسجّل: ٢٠ — نفس رقم «فحص الأرصدة»", () => {
    const chain = movementChain(20, [openingRow], [outMove], 20);
    expect(chain.opening).toBe(20);
  });

  it("مفيش سطر افتتاحي ⇒ يفضل مشتق زي الأول", () => {
    const chain = movementChain(20, [], [outMove], null);
    expect(chain.opening).toBe(23);
  });

  it("السلسلة بتبدأ من الافتتاحي المسجّل وبتوصل لنفس الرصيد", () => {
    // سطر الافتتاح مش حركة: الشاشة بتشيله من صفوف السلسلة وتبدأ من الرقم المسجّل.
    const chain = movementChain(20, [], [outMove], 20);
    expect(chain.closing).toBe(17);
    expect(chain.rows[0]?.after).toBe(17);
  });
});
