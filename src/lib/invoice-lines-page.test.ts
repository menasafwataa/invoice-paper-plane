import { describe, expect, it } from "vitest";
import { INVOICE_LINES_PAGE, linesShownNote, visibleLines } from "./invoice-lines-page";

describe("سطور الفاتورة على الشاشة", () => {
  it("٦٠ ألف سطر: الشاشة بترسم ١٠٠ بس، والقايمة الأصلية ما بتتغيّرش", () => {
    const items = Array.from({ length: 60_000 }, (_, i) => ({ id: String(i) }));
    const started = Date.now();
    const shown = visibleLines(items, INVOICE_LINES_PAGE);
    const ms = Date.now() - started;
    expect(shown).toHaveLength(100);
    expect(shown[0]!.id).toBe("0");
    expect(items).toHaveLength(60_000);
    // مقياس على الجهاز البطيء: تقطيع ١٠٠ عنصر ما يعدّيش ٥٠ مللي حتى على ١ CPU.
    expect(ms).toBeLessThan(50);
  });

  it("لما البنود أقل من الصفحة، كلها بتتعرض زي ما هي", () => {
    const items = [{ id: "1" }, { id: "2" }];
    expect(visibleLines(items, INVOICE_LINES_PAGE)).toEqual(items);
  });

  it("السطر بيقول معروض كام من كام، وبيختفي لما كلهم معروضين", () => {
    expect(linesShownNote(4800, 100)).toBe("معروض 100 من 4800 — اعرض الباقي");
    expect(linesShownNote(100, 100)).toBeNull();
    expect(linesShownNote(0, 100)).toBeNull();
  });
});
