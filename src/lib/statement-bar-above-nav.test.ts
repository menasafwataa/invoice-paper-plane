import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **شريط «الرصيد النهائي» في كشف الحساب كان بيغطي شريط التنقل** (١٩ ديسمبر ٢٠٢٦).
 *
 * الاتنين `fixed inset-x-0 bottom-0 z-30` — نفس المكان ونفس المستوى، فشريط الرصيد كان فوق شريط
 * التنقل بالكامل: على كشف الحساب مفيش طريقة تروح لأي شاشة تانية غير زرار الرجوع. والمساحة تحت
 * الصفحة كانت ٨٠ بكسل، فأقل من ارتفاع الشريطين، وآخر الحركات كانت مغطّاة.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/statement.$kind.$id.tsx"), "utf8");

describe("شريط كشف الحساب", () => {
  it("مش على bottom-0 زي شريط التنقل", () => {
    expect(stripComments(SRC)).not.toContain('fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card px-4 py-3');
    expect(SRC).toContain('bottom-[calc(3.5rem+env(safe-area-inset-bottom))]');
  });

  it("الصفحة ليها مساحة تكفي الشريطين", () => {
    /**
     * **المساحة بتتقاس بالرقم مش بالحرف** (٣٠ ديسمبر ٢٠٢٦): التست كان بيدوّر على `pb-44` بالحرف،
     * والحاوية بقت `pb-56` (مساحة أكبر للشريطين) فبقى أحمر وهو سليم. المطلوب: أي مساحة ≥ ١٧٦ بكسل
     * (pb-44) — الزيادة مكسب، والنقص هو العيب.
     */
    const pad = [...SRC.matchAll(/className="pb-(\d+)"/g)].map((m) => Number(m[1]));
    expect(pad.length).toBeGreaterThan(0);
    expect(Math.max(...pad)).toBeGreaterThanOrEqual(44);
  });
});
