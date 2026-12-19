import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * عدّ صنف وطلع منه صفر (١٩ ديسمبر ٢٠٢٦).
 *
 * خانة الجرد كانت بتفرّغ الصفر: الصنف اللي عدّه صفر يبان كأنه ما اتعدّش، والـplaceholder بيفضل
 * شايل الرصيد القديم. الصفر لازم يتكتب في الخانة.
 */
const screen = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/inventory.tsx"), "utf8");

describe("خانة الجرد والصفر", () => {
  it("الصفر بيفضل مكتوب لما الصنف اتعدّ صفر", () => {
    expect(screen).toMatch(/emptyWhenZero=\{counts\[p\.id\] === undefined\}/);
  });
});
