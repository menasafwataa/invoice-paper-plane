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

  it("ما بتظهرش في سطر «من السيرفر» — لأنها مش من السيرفر", () => {
    expect(rawProblem(kindSwitch)).toBe("");
  });

  it("سطر الفاتورة المعلّقة بيعرض العربي حتى لو النص القديم اتخزن إنجليزي", () => {
    expect(shownSendProblem("kind switch failed")).toContain("مش بتتحول من نقدي لآجل");
  });
});
