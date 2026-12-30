// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSuggestSheetStyle } from "./suggest-sheet";

/**
 * **قايمة الاقتراحات مفتوحة ما تجمّدش الشاشة** (٣٠ ديسمبر ٢٠٢٦، مينا: «تجميد» على فاتورة شراء).
 *
 * الهوك بيسمع `scroll` بالكابتشر — يعني بيشوف سكول **جوه القايمة** نفسها كمان — وكان بيحط الحالة
 * بأوبجكت جديد كل حدث، فرياكت يعيد الرسم، والشيت `fixed` يتحرك، والحركة تولّد حدث سكرول تاني.
 * الاختبار ده بيقيس النتيجة اللي بتفرق للمستخدم: أحداث سكرول كتير بنفس المكان ⇒ **مفيش رندر زيادة**.
 */
let renders = 0;

function Sheet() {
  const anchor = useRef<HTMLInputElement | null>(null);
  const box = useSuggestSheetStyle(anchor, true);
  renders += 1;
  return (
    <div>
      <input ref={anchor} />
      <div data-testid="sheet" style={{ top: box?.top ?? 0 }}>
        {box?.maxHeight ?? 0}
      </div>
    </div>
  );
}

const scroll = () => {
  for (let i = 0; i < 50; i++) {
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
  }
};

describe("هوك مكان القايمة", () => {
  beforeEach(() => {
    renders = 0;
    // jsdom ماعندهاش requestAnimationFrame مضمونة: الهوك بيقع على القياس المباشر لو مش موجودة.
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("خمسين حدث سكرول بنفس المكان ما بيعملوش رندر زيادة", () => {
    const { unmount } = render(<Sheet />);
    const afterFirst = renders;
    scroll();
    expect(renders, "كل حدث سكرول عمل رندر — الحلقة رجعت").toBe(afterFirst);
    unmount();
  });
});
