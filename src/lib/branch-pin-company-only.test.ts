import { describe, expect, it } from "vitest";
import { withServerBranch, type PinDeps } from "./branch-pin";

/**
 * **حركة في الطابور من غير فرع نشط كانت بتتبعت على الشركة النشطة** (١٩ ديسمبر ٢٠٢٦).
 *
 * `withServerBranch` كان بيشتغل بس لما فيه فرع: `const pin = branchId && company ? branchId : null`
 * ⇒ من غير فرع مفيش أي `set_active_scope`، والسيرفر بياخد الشركة من `user_scope` وقت الإرسال.
 * شغل شركة «أ» أوفلاين واتبع بعد التبديل لـ«ب» كان يتكتب على «ب».
 */
function deps(active: string | null, branch: string | null) {
  const calls: string[] = [];
  const d: PinDeps = {
    company: () => active,
    active: () => branch,
    set: async (company, b) => {
      calls.push(`set:${company}:${b}`);
    },
    setCompany: async (company) => {
      calls.push(`company:${company}`);
    },
  };
  return { d, calls };
}

describe("تثبيت نطاق الحركة", () => {
  it("فرع + شركة: الفرع بيتثبت زي الأول", async () => {
    const { d, calls } = deps("B", "b1");
    await withServerBranch("a1", async () => "ok", d, "A");
    expect(calls).toContain("set:A:a1");
    expect(calls.some((c) => c.startsWith("company:"))).toBe(false);
  });

  it("شركة بس (مفيش فرع): الشركة بتتثبت", async () => {
    const { d, calls } = deps("B", null);
    await withServerBranch(null, async () => "ok", d, "A");
    expect(calls).toContain("company:A");
  });

  it("لا فرع ولا شركة: مفيش أي تثبيت — السلوك القديم زي ما هو", async () => {
    const { d, calls } = deps("B", null);
    await withServerBranch(null, async () => "ok", d);
    expect(calls).toEqual([]);
  });

  it("شركة الحركة = الشركة النشطة: مفيش تثبيت زيادة", async () => {
    const { d, calls } = deps("A", null);
    await withServerBranch(null, async () => "ok", d, "A");
    expect(calls).toEqual([]);
  });
});
