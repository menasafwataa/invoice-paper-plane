import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

/**
 * **تنبيه «بيع بأقل من التكلفة» ما بيفشلش في صمت** (١٩ ديسمبر ٢٠٢٦).
 *
 * `alertBelowCost` كان بيقرا `products.cost_price`. بعد `REVOKE select (cost_price)` على
 * `products` (`20261219450000`)، القراءة بترجع `permission denied` للمندوب، والنداء فوق
 * `.catch(() => undefined)` بيبلع الخطأ — فالتنبيه بيقف **من غير أي أثر**.
 *
 * المصدر الصح: `products_with_cost` (المالك والمدير بس). المندوب بيرجعله صفر صفوف مش خطأ،
 * وتنبيهه بيتكتب على السيرفر جوه `_notify_on_invoice` وقت الحفظ (`20261219460000`).
 */
const SRC = readFileSync("src/lib/data.ts", "utf8");

describe("مصدر تكلفة تنبيه البيع بأقل من التكلفة", () => {
  it("بيقرا التكلفة من products_with_cost", () => {
    expect(SRC).toContain('fromAny("products_with_cost").select("id,cost_price")');
  });

  it("ما بيقراش العمود المسحوب من products", () => {
    expect(stripComments(SRC)).not.toContain('fromAny("products").select("id,cost_price")');
  });

  it("العمود المسحوب مذكور كسبب في نفس المكان — عشان محدش يرجّعه", () => {
    const at = SRC.indexOf("export async function alertBelowCost");
    expect(at).toBeGreaterThan(-1);
    const body = SRC.slice(at, at + 2000);
    expect(body).toContain("products_with_cost");
    expect(body).toContain("REVOKE");
  });
});
