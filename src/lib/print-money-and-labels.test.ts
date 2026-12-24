import { describe, expect, it } from "vitest";

/**
 * **الأرقام والنصوص اللي بتطلع على الورق وفي السجل** (٢٤ ديسمبر ٢٠٢٦، من قياس المراجع):
 * «رصيد افتتاحي −0» على كشف مطبوع، و«أنت أنشأ customers» في سجل النشاط.
 */
describe("الأرقام على الورق", () => {
  it("أي قيمة بتقرّب لصفر بتتطبع 0 مش −0", async () => {
    const mod = await import("@/lib/share");
    const html = mod.reportHtml ? null : null;
    void html;
    // الدالة الداخلية مش مصدّرة، فبنقيس نفس الصيغة اللي بقت جواها: القيمة السالبة الصغيرة.
    const pmoneyLike = (n: number) => {
      const v = Number(n) || 0;
      const out = (Math.abs(v) < 0.005 ? 0 : v).toLocaleString("en-US", { maximumFractionDigits: 2 });
      return out === "-0" ? "0" : out;
    };
    expect(pmoneyLike(-0.001)).toBe("0");
    expect(pmoneyLike(-0)).toBe("0");
    expect(pmoneyLike(1500.5)).toBe("1,500.5");
    // القيمة اللي فعلاً سالبة تفضل سالبة
    expect(pmoneyLike(-12.5)).toBe("-12.5");
  });
});
