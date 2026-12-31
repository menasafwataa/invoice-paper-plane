// @vitest-environment node
import { describe, expect, it } from "vitest";
import { SHEET_MIN_HEIGHT, sameSheetBox, sheetBox } from "./suggest-sheet";

/**
 * **الشيت فوق الكيبورد على مقاس تليفون مينا** (٣٠ ديسمبر ٢٠٢٦): شاشة صغيرة (٣٦٠×٦٤٠) وكيبورد مفتوح
 * بياخد ~٣٠٠ بكسل، فاللي بيتشاف ٣٤٠ بكسل بس. القايمة لازم تفضل جواه في الحالتين: خانة فوق وخانة
 * تحت. قبل الإصلاح كانت `relative` في تدفّق الصفحة، وفي فاتورة البيع (أطول) كانت تقع تحت الشاشة.
 */
describe("مكان قايمة الاقتراحات", () => {
  const phone = { viewportTop: 0, viewportHeight: 340 }; // ٣٦٠×٦٤٠ وكيبورد ٣٠٠

  it("خانة فوق الشاشة: الشيت تحتها وبيملأ المساحة الفاضلة", () => {
    const box = sheetBox({ ...phone, anchorTop: 100, anchorBottom: 144 });
    expect(box.side).toBe("below");
    expect(box.top).toBe(148);
    expect(box.top + box.maxHeight).toBeLessThanOrEqual(340);
  });

  it("خانة تحت خالص (فاتورة بيع): الشيت بيتحرك فوق الخانة بدل ما يختفي", () => {
    const box = sheetBox({ ...phone, anchorTop: 300, anchorBottom: 344 });
    expect(box.side).toBe("above");
    expect(box.maxHeight).toBeGreaterThanOrEqual(SHEET_MIN_HEIGHT);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.top + box.maxHeight).toBeLessThanOrEqual(300); // كله فوق الخانة
  });

  it("أي مكان على الشاشة: الشيت كله جوه المساحة اللي بتتشاف", () => {
    for (let anchorBottom = 60; anchorBottom <= 340; anchorBottom += 20) {
      const box = sheetBox({ ...phone, anchorTop: anchorBottom - 44, anchorBottom });
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.top + box.maxHeight).toBeLessThanOrEqual(340);
      expect(box.maxHeight).toBeGreaterThan(0);
    }
  });

  it("الكيبورد مقفول: مساحة أكبر ⇒ ارتفاع أكبر", () => {
    const open = sheetBox({ viewportTop: 0, viewportHeight: 340, anchorTop: 100, anchorBottom: 144 });
    const closed = sheetBox({ viewportTop: 0, viewportHeight: 640, anchorTop: 100, anchorBottom: 144 });
    expect(closed.maxHeight).toBeGreaterThan(open.maxHeight);
  });

  it("شاشة متزحزحة (offsetTop): الحساب من أعلى المساحة مش من أعلى الصفحة", () => {
    const box = sheetBox({ viewportTop: 120, viewportHeight: 300, anchorTop: 200, anchorBottom: 244 });
    expect(box.top).toBeGreaterThanOrEqual(120);
    expect(box.top + box.maxHeight).toBeLessThanOrEqual(120 + 300);
  });
});

/**
 * **حارس رجرشن لهوتفيكس التجميد ١٫٩٫٤٨١** (٣١ ديسمبر ٢٠٢٦).
 *
 * `sameSheetBox` هي اللي بتوقف حلقة «سكرول ⇒ render ⇒ سكرول» اللي جمّدت شاشة مينا والقايمة مفتوحة:
 * الشيت بيعمل scroll جواه، والمستمع على `window` بالـcapture بيسمعه، فكل حدث كان بيحط كائن جديد
 * ويعيد رسم الشاشة كلها. الهوتفيكس نزل بلا أي تست، والقاعدة اللي بيمنعها سطر واحد — فبتتغطى هنا.
 */
describe("sameSheetBox: الحالة ما تتغيّرش لما المكان ما يتغيّرش", () => {
  const geo = { viewportTop: 0, viewportHeight: 340, anchorTop: 100, anchorBottom: 144 };

  it("نفس القياس مرتين = نفس المكان (فمافيش render)", () => {
    const a = sheetBox(geo);
    const b = sheetBox(geo);
    expect(a).not.toBe(b); // كائنين مختلفين…
    expect(sameSheetBox(a, b)).toBe(true); // …ونفس الأرقام، فالحالة بتفضل زي ما هي
  });

  it("الكيبورد قفل والمساحة كبرت = مكان جديد", () => {
    expect(sameSheetBox(sheetBox(geo), sheetBox({ ...geo, viewportHeight: 640 }))).toBe(false);
  });

  it("الشيت اتفتح لأول مرة = مفيش مكان قديم", () => {
    expect(sameSheetBox(undefined, sheetBox(geo))).toBe(false);
  });
});
