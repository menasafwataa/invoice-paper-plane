import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { addStockDeltas, stockDeltaBetween } from "./accounting";
import { stripComments } from "@/test/strip-comments";

/**
 * تعديلين ورا بعض على نفس الفاتورة.
 *
 * الطابور بيسيب سطر واحد لكل فاتورة (آخر حالة)، وفرق المخزون بيتحفظ مع السطر ده. لو السطر الجديد
 * خد فرق التعديل الجديد بس، فرق التعديل الأول يضيع: ١٠٠ → (٢→٤) ٩٨ → (٤→٣) **١٠١** بدل ٩٩.
 * المفروض المخزون يمشي على الصافي من الأصل: ٢ → ٣ يعني −١.
 */
const line = (qty: number) => ({ product_id: "p1", qty, unit_factor: 1 });
const sum = (rows: Array<{ delta: number }> | undefined) => (rows ?? []).reduce((s, r) => s + r.delta, 0);

describe("تعديل متكرر على نفس الفاتورة — المخزون", () => {
  it("٢ → ٤ → ٣: المخزون ٩٩، مش ١٠١", () => {
    const base = 100;
    // التعديل الأول: ٢ → ٤
    const first = stockDeltaBetween("credit_sale", [line(2)], [line(4)]);
    expect(sum(first)).toBe(-2);
    const afterFirst = base + sum(first);
    expect(afterFirst).toBe(98);

    // التعديل التاني: اللي على الشاشة بقى ٤، والجديد ٣. الطابور فيه فرق الأول.
    const second = addStockDeltas(first, stockDeltaBetween("credit_sale", [line(4)], [line(3)]));
    expect(sum(second)).toBe(-1);
    expect(base + sum(second)).toBe(99);

    // من غير الجمع (الكود القديم) كان بيطلع ١٠١.
    const oldWay = stockDeltaBetween("credit_sale", [line(4)], [line(3)]);
    expect(base + sum(oldWay)).toBe(101);
  });

  it("تعديل تالت ٣ → ٢: المخزون يرجع ١٠٠", () => {
    const base = 100;
    const first = stockDeltaBetween("credit_sale", [line(2)], [line(4)]);
    const second = addStockDeltas(first, stockDeltaBetween("credit_sale", [line(4)], [line(3)]));
    const third = addStockDeltas(second, stockDeltaBetween("credit_sale", [line(3)], [line(2)]));
    expect(sum(third)).toBe(0);
    expect(base + sum(third)).toBe(100);
  });

  it("بنود الصف على الشاشة ضاعت ([]): سطر الطابور هو اللي بيحدد الكمية القديمة", () => {
    const base = 100;
    const first = stockDeltaBetween("credit_sale", [line(2)], [line(4)]);
    // الشاشة بقت من غير بنود، فبنقرا من بنود سطر الطابور (٤) — مش من صف فاضي (٠).
    const queuedItems = [line(4)];
    const second = addStockDeltas(first, stockDeltaBetween("credit_sale", queuedItems, [line(3)]));
    expect(base + sum(second)).toBe(99);
  });

  it("مرتجع: نفس القاعدة بالعكس", () => {
    const base = 100;
    const first = stockDeltaBetween("sale_return", [line(2)], [line(4)]);
    expect(sum(first)).toBe(2);
    const second = addStockDeltas(first, stockDeltaBetween("sale_return", [line(4)], [line(3)]));
    expect(sum(second)).toBe(1);
    expect(base + sum(second)).toBe(101);
  });
});

const SCREEN = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

describe("حفظ التعديل — السطر اللي بيتكتب في القوايم", () => {
  it("القايمة بتتكتب ببنود الفاتورة، مش صف السيرفر الفاضي", () => {
    expect(stripComments(SCREEN)).not.toContain("rememberInvoice(qc, inv);");
    expect(SCREEN).toContain("rememberInvoice(qc, { ...inv, invoice_items: savedLines } as unknown as Invoice);");
  });

  it("فرق المخزون بيتجمع مع فرق التعديل اللي في الطابور", () => {
    expect(SCREEN).toContain("const queued = queuedUpdateFor(readQueue(uid), editing.id);");
    expect(SCREEN).toContain("const linesOnScreen = queued?.items ?? editing.invoice_items ?? [];");
    expect(SCREEN).toContain("addStockDeltas(");
  });
});
