import { describe, expect, it } from "vitest";
import { shouldWriteDraft } from "./invoice-draft";

/**
 * **مسودة المستند اللي بيتعمّر لوحده** (٢٥ ديسمبر ٢٠٢٦، vc273): مرتجع شراء ٤ بنود كان بيتخرج منه
 * وما بيتكتبش له مسودة (الشاشة «نضيفة» لأنها اتعمّرت من الأصل مش بإيده)، فيرجع يلاقيها فاضية.
 */
describe("كتابة مسودة المستند المعمّر", () => {
  it("بنود من مستند أصل + مفيش تغيير بإيد ⇒ بيتكتب مسودة", () => {
    expect(shouldWriteDraft({ dirty: false, seededFromSource: true, itemsCount: 4 })).toBe(true);
  });

  it("شاشة فاضية معمّرة ⇒ ما بتكتبش مسودة", () => {
    expect(shouldWriteDraft({ dirty: false, seededFromSource: true, itemsCount: 0 })).toBe(false);
  });

  it("شاشة جديدة فاضية ⇒ ما بتكتبش مسودة", () => {
    expect(shouldWriteDraft({ dirty: false, seededFromSource: false, itemsCount: 0 })).toBe(false);
  });

  it("أي تغيير بإيد ⇒ بيتكتب مسودة زي الأول", () => {
    expect(shouldWriteDraft({ dirty: true, seededFromSource: false, itemsCount: 1 })).toBe(true);
  });
});
