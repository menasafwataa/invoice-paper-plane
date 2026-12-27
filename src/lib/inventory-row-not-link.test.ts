import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * **الشاشة ما بتطلعش من الجرد** (شكوى مينا ٢١ ديسمبر: «الجرد بيعلق وبيدخلني على حركه الصنف»).
 *
 * الصف كله كان `<Link to="/product-movement">`، فأي دوسة جوه خانة العدّ كانت بتطلع من الشاشة
 * وتضيّع الجردة. القاعدة: الحركة بتتفتح من **اسم الصنف بس**، والصف `<div>` مش لينك.
 * التست ده بيقرا الشاشة نفسها — لأنه عيب في الشكل، مش في دالة.
 */
const src = readFileSync("src/routes/_authenticated/inventory.tsx", "utf8");

describe("شاشة الجرد: الصف مش لينك", () => {
  it("فيه لينك واحد بس لحركة الصنف في الشاشة", () => {
    const links = src.match(/<Link to="\/product-movement"/g) ?? [];
    expect(links).toHaveLength(1);
  });

  it("اللينك جوه اسم الصنف، والصف نفسه <div>", () => {
    const linkAt = src.indexOf('<Link to="/product-movement"');
    const nameAt = src.lastIndexOf("<p className=\"truncate text-sm font-bold\">", linkAt);
    const rowAt = src.lastIndexOf("<div key={p.id}", linkAt);
    expect(nameAt).toBeGreaterThan(-1);
    expect(rowAt).toBeGreaterThan(-1);
    expect(nameAt).toBeLessThan(linkAt);
    // الصف `<div key={p.id}>` — لو رجع `<Link key={p.id}` الجردة تتضيّع تاني.
    expect(src.includes("<Link key={p.id}")).toBe(false);
    expect(src.includes("<Link\n              key={p.id}")).toBe(false);
  });

  /**
   * **وقت الجرد الاسم نفسه مش لينك** (٢٧ ديسمبر ٢٠٢٦، بند ٣ لسه بيحصل عند مينا). الصف بقى `<div>`
   * من ٢١ ديسمبر، لكن الاسم فضل لينك كبير جوه خانة العدّ — دوسة عليه وسط الجرد بتطلع من الشاشة.
   */
  it("وقت الجرد اسم الصنف نصّ عادي، مش لينك", () => {
    expect(src).toContain("{stocktake ? (");
    expect(src).toContain("<span>{p.name}</span>");
    const gateAt = src.indexOf("{stocktake ? (");
    const linkAt = src.indexOf('<Link to="/product-movement"');
    expect(gateAt).toBeGreaterThan(-1);
    expect(linkAt).toBeGreaterThan(gateAt);
  });

  it("خانة العدّ ما بتعملش تنقّل", () => {
    const boxAt = src.indexOf('placeholder={t("العدّ")}');
    expect(boxAt).toBeGreaterThan(-1);
    const around = src.slice(Math.max(0, boxAt - 600), boxAt + 600);
    expect(around.includes("navigate(")).toBe(false);
    expect(around.includes("<Link")).toBe(false);
  });
});
