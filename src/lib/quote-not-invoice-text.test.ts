import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **عرض السعر مش فاتورة** (١٩ ديسمبر ٢٠٢٦): شاشة عرض السعر كانت بتقول «بعد هذه الفاتورة: ١٧٠ (علينا)
 * (مدفوعة نقداً — الرصيد زي ما هو)»، ونفس السطر ظاهر على مرتجع البيع. عرض السعر وعد بسعر — مفيش دفع
 * ومفيش أثر على رصيد — والمرتجع مش بيدفع أصلًا.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

describe("سطر الرصيد بعد الفاتورة", () => {
  it("مش بيظهر على عرض السعر", () => {
    expect(SRC).toContain("{!noParty && selected && !balancesMissing && !isQuote && (");
  });

  it("«مدفوعة نقداً» مش على مرتجع", () => {
    expect(SRC).toContain("{cashMode && !isReturnType && (");
  });
});
