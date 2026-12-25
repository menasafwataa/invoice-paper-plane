import { describe, expect, it } from "vitest";
import { applyDeletes } from "./read-all";

/**
 * **الحذف لازم يتشال من القراءة** (٢٥ ديسمبر ٢٠٢٦، vc282).
 *
 * سند اتحذف على vc280 ورجع في كشف المورد على vc281، وعدّاد المستندات فضل زي ما هو بعد الحذف —
 * الاتنين من نفس السبب: `readAll` كان بيقرا المحفوظ ويزوّد الطابور، ومابيطبّقش الحذف اللي في الطابور.
 */
describe("تطبيق الحذف على القراءة", () => {
  it("الصف المحذوف بيختفي واللي جنبه بيفضل", () => {
    const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(applyDeletes(rows, new Set(["b"])).map((r) => r.id)).toEqual(["a", "c"]);
  });

  it("مفيش حذف ⇒ نفس الصفوف بالحرف", () => {
    const rows = [{ id: "a" }];
    expect(applyDeletes(rows, new Set())).toBe(rows);
  });
});
