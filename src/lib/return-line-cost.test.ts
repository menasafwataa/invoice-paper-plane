import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **المرتجع بيتحسب بتكلفته** (٢٩ ديسمبر ٢٠٢٦، مراجعة الفلوس: ٣ مرتجعات كلهم `ref_invoice_id = null`).
 *
 * `documentProfit` بياخد تكلفة السطر نفسه (`lineCost`)؛ `orig` بتأثر في نصيب الخصم بس. فسطر مرتجع
 * بلا `unit_cost` بيطلع ربحه = قيمته كاملة، يعني ربح وهمي.
 */
const SRC = stripComments(readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8"));

describe("تكلفة سطور المرتجع", () => {
  it("سطور المرتجع بتتسجل بتكلفة، مش بلا تكلفة", () => {
    expect(SRC).toContain("let savedItems = isSale || isReturnType");
  });

  it("والتكلفة من الفاتورة الأصلية لو مربوطة، وإلا من كارت الصنف", () => {
    expect(SRC).toContain("const sourceLineCost = (productId: string | null) => {");
    expect(SRC).toContain("const line = (source?.invoice_items ?? []).find((it) => it.product_id === productId);");
    expect(SRC).toContain("(isReturnType ? sourceLineCost(it.product_id) : 0) || freezeCost(it.product_id, it.unit_factor)");
  });
});
