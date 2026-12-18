import { describe, expect, it } from "vitest";
import { invoiceSendProblem, rawProblem, shownSendProblem } from "./offline-errors";

/**
 * تعديل بيفشل لأن السيرفر رفض تحويل نوع الفاتورة.
 *
 * مينا شاف السطر «من السيرفر: kind switch failed» — ودي رسالة **التطبيق** نفسه (KindSwitchError في
 * data.ts)، مش السيرفر. كانت بتوصل إنجليزي في سطر مكتوب فوقه «من السيرفر»، فيقراها كأن القاعدة باظت.
 * والرسالة العربية القديمة ما كانتش بتقول له يعمل إيه.
 */
const kindSwitch = new Error("kind switch failed");

describe("رسالة تحويل النوع", () => {
  it("بتوصل عربي وتقول له يعمل إيه", () => {
    const words = invoiceSendProblem(kindSwitch);
    expect(words).toContain("مش بتتحول من نقدي لآجل");
    expect(words).toContain("شيل التعديل");
    // ومفيش إنجليزي في السطر اللي بيقوله
    expect(words).not.toMatch(/kind switch/i);
  });

  it("سطر «من السيرفر» بيعرض سبب الرفض الحقيقي، مش الرسالة العامة", () => {
    // الـRPC بيرفض بأربع جمل، وكل واحدة ليها حل مختلف — فالسطر لازم يقول أي واحدة.
    const withReturns = Object.assign(new Error("kind switch failed"), {
      cause: { message: "invoice has returns and cannot change type" },
    });
    expect(rawProblem(withReturns)).toBe("الفاتورة دي عليها مرتجع، فمينفعش نوعها يتغيّر");

    const notSale = Object.assign(new Error("kind switch failed"), { cause: { message: "not a sale" } });
    expect(rawProblem(notSale)).toBe("دي مش فاتورة بيع");

    const noCompany = Object.assign(new Error("kind switch failed"), { cause: { message: "no company" } });
    expect(rawProblem(noCompany)).toBe("مفيش شركة مربوطة بالحساب");

    // سبب مش معروف: النص زي ما هو، مش مترجم غلط ولا مخفي.
    const other = Object.assign(new Error("kind switch failed"), { cause: { message: "some new refusal" } });
    expect(rawProblem(other)).toBe("some new refusal");

    // ومفيش سبب خالص: السطر يبقى فاضي زي الأول.
    expect(rawProblem(kindSwitch)).toBe("");
  });

  it("سطر الفاتورة المعلّقة بيعرض العربي حتى لو النص القديم اتخزن إنجليزي", () => {
    expect(shownSendProblem("kind switch failed")).toContain("مش بتتحول من نقدي لآجل");
  });
});
