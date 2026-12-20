import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildReport } from "./accounting";
import type { Invoice } from "./types";
import { stripComments } from "@/test/strip-comments";

/**
 * **الضريبة جزء من اللي اتحصّل، مش دخل** (٢٠ ديسمبر ٢٠٢٦).
 *
 * في تقرير البيع كان فيه سطر اسمه «مصاريف إضافية (دخل)» بيحمل الضريبة المحصّلة — الرقم صح
 * (الضريبة في `r.tax` لوحدها ومستبعدة من الربح)، والاسم هو اللي كان بيقول إنها دخل.
 * الإصلاح عرض بس: الاسم اتشال منه «(دخل)»، وسطر «منها ضريبة» ظهر تحت صافي البيع.
 * **ولا رقم اتغيّر.**
 */
const sale = (): Invoice =>
  ({
    id: "s1",
    invoice_type: "credit_sale",
    party_id: "c1",
    subtotal: 1000,
    discount: 0,
    total: 1140,
    extra_total: 140,
    paid_amount: 1140,
    created_at: "2026-12-20T09:00:00.000Z",
    extra_charges: [{ name: "ضريبة 14%", amount: 140 }],
    invoice_items: [{ id: "l1", product_id: "p1", product_name: "صنف", unit: "قطعة", qty: 1, price: 1000, discount: 0, total: 1000, unit_factor: 1, unit_cost: 450 }],
  }) as unknown as Invoice;

const product = { id: "p1", name: "صنف", cost_price: 450 } as never;

describe("سطر الضريبة في تقرير البيع", () => {
  const r = buildReport([sale()], [], [product], "all", new Date("2026-12-21T00:00:00.000Z"));

  it("الضريبة في خانتها، والأرقام ما اتغيّرتش", () => {
    // `sales` بيحمل اللي المستخدم دفعه فعلًا (١٠٠٠ + ١٤٠ ضريبة) — ده قرار موثّق في `accounting.ts`
    // ومش بيتغيّر هنا. اللي اتغيّر الاسم وسطر «منها ضريبة» بس.
    expect(r.sales).toBe(1140);
    expect(r.tax).toBe(140);
    // الربح: ١٠٠٠ − ٤٥٠ تكلفة = ٥٥٠، والضريبة مستبعدة منه.
    expect(r.grossProfit).toBe(550);
  });

  it("«مصاريف إضافية» من غير «(دخل)»، وسطر «منها ضريبة» موجود", () => {
    const SCREEN = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/reports.tsx"), "utf8");
    expect(stripComments(SCREEN)).not.toContain('t("مصاريف إضافية (دخل)")');
    expect(SCREEN).toContain('t("منها ضريبة: {v}"');
    expect(SCREEN).toContain('t("منها ضريبة")');
  });
});
