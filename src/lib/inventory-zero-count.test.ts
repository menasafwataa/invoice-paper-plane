import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

/**
 * عدّ صنف وطلع منه صفر (١٩ ديسمبر ٢٠٢٦).
 *
 * خانة الجرد كانت بتفرّغ الصفر: الصنف اللي عدّه صفر يبان كأنه ما اتعدّش، والـplaceholder بيفضل
 * شايل الرصيد القديم. الصفر لازم يتكتب في الخانة.
 *
 * **الحارس اتحدّث ٢١ ديسمبر ٢٠٢٦:** كان مثبّت التعبير القديم بالحرف
 * (`emptyWhenZero={counts[p.id] === undefined}`)، ولما الصفوف بقت `memo` والعدّاد بقى متغيّر محلي
 * (`count`) التعبير اتغيّر والسلوك ما اتغيّرش. بقى بيثبت السلوك: الخانة بتتفرّغ بس لما العدّ ما
 * يكونش موجود — مش لما يكون صفر.
 */
const screen = stripComments(readFileSync(resolve(process.cwd(), "src/routes/_authenticated/inventory.tsx"), "utf8"));

describe("خانة الجرد والصفر", () => {
  it("الصفر بيفضل مكتوب لما الصنف اتعدّ صفر", () => {
    // `emptyWhenZero` مربوط بغياب العدّ، مش بقيمته
    const wiring = [...screen.matchAll(/emptyWhenZero=\{([^}]*)\}/g)].map((m) => (m[1] ?? "").trim());
    expect(wiring.length, "خانة الجرد لازم تحدّد emptyWhenZero صراحة").toBeGreaterThan(0);
    for (const expr of wiring) {
      expect(expr, "الخانة بتتفرّغ على الصفر — الصفر عدّ مش فراغ").not.toMatch(/===\s*0\b/);
      expect(expr, "الخانة لازم تتفرّغ بس لما العدّ ما يكونش موجود").toMatch(/undefined/);
    }
  });
});
