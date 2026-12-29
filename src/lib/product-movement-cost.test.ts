import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **شاشة حركة الصنف** (٢٩ ديسمبر ٢٠٢٦، مراجعة المخزون والجرد).
 *
 * ١. سطور السجل (جرد/تعديل كمية) كانت بتحسب الفرق بالفلوس من `cost_price` الخام، فالصنف اللي سعره
 *    من آخر فاتورة شراء كان سطره يطلع بلا فلوس، وهو نفس الصنف اللي الكارت بيقيّمه بسعر الفاتورة.
 * ٢. نص الواتساب والورق كانوا بيطبعوا «رصيد افتتاحي» حتى لما الشاشة تعتبره رقم مخترع وتمنعه
 *    (`inventedOpening`) — نفس الصنف، رقم في الرسالة ومش على الشاشة.
 */
const SRC = stripComments(readFileSync(resolve(process.cwd(), "src/routes/_authenticated/product-movement.tsx"), "utf8"));

describe("حركة الصنف: مصدر التكلفة", () => {
  it("الفرق بالفلوس بيتحسب من shownPurchaseCost مش من cost_price الخام", () => {
    expect(SRC).toContain("shownPurchaseCost(selected");
    expect(SRC).not.toContain("* Number(selected.cost_price)");
  });
});

describe("حركة الصنف: الرسالة والورق زي الشاشة", () => {
  it("الافتتاحي المخترع ما بيتطبعش في الواتساب ولا على الورق", () => {
    expect(SRC).toContain("adjustment && !inventedOpening");
    expect(SRC).not.toMatch(/\(adjustment \? `\\n/);
  });
});
