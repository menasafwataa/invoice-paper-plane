import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every money figure a person reads carries its unit, and the unit is the <Money> shape: smaller,
 * quieter, never split. A raw `{formatMoney(x)}` in a screen prints a number with no «ج.م» next to
 * it - which is how the custody screen ended up with a green «0» and a green «+500» and no unit.
 *
 * The count is every `formatMoney(` in the file, not only the ones inside JSX: a figure inside a
 * `t(...)` message or a toast is read by the same person, and «المتبقي على الفاتورة: 250» without
 * its unit is the same mistake. The baseline is the real number per file and it may only go down:
 * a new raw money figure fails this test, and converting one means lowering its number here.
 * Money.tsx is the component itself.
 */
const BASELINE: Record<string, number> = {
  "src/components/app/ImportInvoiceList.tsx": 1,
  "src/components/app/PendingWritesDialog.tsx": 2,
  "src/routes/_authenticated/cheques.tsx": 4,
  "src/routes/_authenticated/collections.tsx": 9,
  "src/routes/_authenticated/custody.tsx": 2,
  "src/routes/_authenticated/import-legacy.tsx": 7,
  "src/routes/_authenticated/index.tsx": 4,
  "src/routes/_authenticated/inventory.tsx": 4,
  "src/routes/_authenticated/invoice.$id.tsx": 16,
  "src/routes/_authenticated/invoices.tsx": 8,
  "src/routes/_authenticated/item-search.tsx": 8,
  "src/routes/_authenticated/new-order.tsx": 4,
  "src/routes/_authenticated/orders.tsx": 2,
  "src/routes/_authenticated/parties.tsx": 8,
  "src/routes/_authenticated/payments.tsx": 9,
  "src/routes/_authenticated/price-lists.tsx": 1,
  "src/routes/_authenticated/pricing.tsx": 2,
  "src/routes/_authenticated/products.tsx": 4,
  "src/routes/_authenticated/profit-rank.tsx": 2,
  "src/routes/_authenticated/profits.tsx": 5,
  "src/routes/_authenticated/quotations.tsx": 1,
  "src/routes/_authenticated/reports.tsx": 36,
  "src/routes/_authenticated/settings.tsx": 2,
  "src/routes/_authenticated/statement.$kind.$id.tsx": 10,
  "src/routes/_authenticated/uncosted.tsx": 2,
  "src/routes/_authenticated/warehouses.tsx": 3,
  "src/routes/order.$token.tsx": 2,
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(p) && !/\.test\./.test(p)) out.push(p);
  }
  return out;
}

describe("a money figure is never raw", () => {
  it("no screen prints formatMoney where a person reads it", () => {
    const grew: string[] = [];
    for (const file of [...walk("src/routes"), ...walk("src/components")]) {
      if (file.endsWith("components/app/Money.tsx")) continue;
      const n = (readFileSync(file, "utf8").match(/formatMoney\(/g) ?? []).length;
      const budget = BASELINE[file] ?? 0;
      if (n > budget) grew.push(`${file}: ${n} raw money figures, budget ${budget}`);
    }
    expect(grew).toEqual([]);
  });

  it("the budget only goes down", () => {
    const stale: string[] = [];
    for (const [file, budget] of Object.entries(BASELINE)) {
      const n = (readFileSync(file, "utf8").match(/formatMoney\(/g) ?? []).length;
      if (n < budget) stale.push(`${file}: budget ${budget}, now ${n} — lower it`);
    }
    expect(stale).toEqual([]);
  });
});
