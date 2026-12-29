import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Mena converted an order to an invoice with no signal. The conversion worked, and then the screen
 * that opens the invoice said «الصفحة دي محتاجة نت» — an invoice made a second earlier, refusing to
 * open. The save refreshed the lists and left the invoice itself off the device.
 */
const SAVE = readFileSync("src/routes/_authenticated/new-invoice.tsx", "utf8");
const DATA = readFileSync("src/lib/data.ts", "utf8");

describe("an invoice just saved on the phone opens on the phone", () => {
  it("puts the saved invoice into the key the invoice screen reads", () => {
    expect(SAVE).toContain('qc.setQueryData(["invoice", inv.id]');
  });

  it("puts its lines with it, so the paper is never a total with no items", () => {
    const seed = SAVE.slice(SAVE.indexOf('qc.setQueryData(["invoice", inv.id]'));
    expect(seed.slice(0, 200)).toContain("invoice_items: savedLines");
    // البنود بقت بتتبني بـ`linesForSave` (٢٩ ديسمبر ٢٠٢٦): السطر اللي كميته/سعره/خصمه ما اتغيّروش
    // بيحتفظ بإجماليه المخزّن، ففتح فاتورة قديمة وحفظها مايغيّرش رقم. اللي بيتحقق هنا: البنود
    // لسه بتروح مع المستند في نفس الكتابة.
    expect(SAVE).toContain("const savedLines = linesForSave(savedItems,");
  });

  it("does it before the screen changes at all", () => {
    /**
     * **المستند بقى يفضل مفتوح بعد الحفظ** (٢٩ ديسمبر ٢٠٢٦، ٤٤٥ — طلب مينا): كان الحفظ بيطير على
     * صفحة الفاتورة، فالسجل لازم يتكتب قبل الحركة. دلوقتي مفيش حركة لصفحة الفاتورة أصلًا؛ الشاشة
     * بتفضل مكانها وبتتحوّل لوضع «تعديل» على نفس الفاتورة. الشرط اللي بيتحقق منه: السجل بيتكتب
     * **قبل** أي تغيير في الشاشة، وإن مفيش طيران على `/invoice/$id` بعد الحفظ.
     */
    const seeded = SAVE.indexOf('qc.setQueryData(["invoice", inv.id]');
    const saved = SAVE.lastIndexOf("setJustSaved(true);");
    expect(seeded).toBeGreaterThan(0);
    expect(saved).toBeGreaterThan(seeded);
    expect(SAVE).not.toContain('navigate({ to: "/invoice/$id", params: { id: inv.id }, replace: true });');
    expect(SAVE).toContain('edit: String(inv.id)');
  });

  it("treats a failed request as being offline, so the invoice's own notice is shown", () => {
    expect(DATA).toContain("if (isOfflineNow() || isNetworkFailure(e)) throw await notHere();");
  });
});

/**
 * A conversion that "worked" and then showed an invoice with nothing on it. The order arrives from
 * the list, and the list can land after the screen has drawn.
 */
describe("a converted order fills its draft when the order lands", () => {
  it("fills the lines the moment the order is known, not only at first render", () => {
    expect(SAVE).toContain("const filledFromOrder = useRef(Boolean(ordering));");
    expect(SAVE).toContain("setItems((current) => (current.length ? current : lines));");
  });

  it("never replaces what he has already typed", () => {
    expect(SAVE).toContain("if (!ordering || filledFromOrder.current) return;");
  });

  it("cannot save a draft with no lines, so the database is never asked to refuse one", () => {
    // النص بقى رسالة سبب واحدة في دالة الحفظ (٢٦ ديسمبر ٢٠٢٦)، مش توست مكتوب في مكانه.
    expect(SAVE).toContain('t("ضيف صنف واحد على الأقل")');
  });
});
