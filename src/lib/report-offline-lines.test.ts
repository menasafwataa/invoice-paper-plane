import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { attachLinesToInvoices } from "./data";
import type { Invoice, InvoiceItem } from "./types";

/**
 * التقرير أوفلاين: الفواتير ببنودها من اللي على الجهاز.
 *
 * مينا (١٦ ديسمبر ٦:٥٣) بعت صورة لشاشة التقارير وهي بتقول «الصفحة دي محتاجة نت» — شاشة مالية، أوفلاين،
 * والبرنامج رايح يبقى محلي بالكامل. السبب إن استعلام «الفواتير ببنودها» بيرمي NeedsConnectionError لما
 * نسخة البنود (المرايا) مش موجودة أو مش مغطية الفترة، مع إن الفواتير وبنودها موجودين على الجهاز في
 * مخزن الشاشات. الدالة دي بتجمّعهم بدل ما الشاشة تقف.
 */
const header = (id: string, created: string) => ({ id, created_at: created, total: 100, invoice_type: "credit_sale" }) as Invoice;
const line = (invoice_id: string, total: number) => ({ invoice_id, product_id: "p1", product_name: "صنف", unit: "قطعة", qty: 1, price: total, total }) as InvoiceItem;

describe("تجميع الفواتير وبنودها من الجهاز", () => {
  it("بيرجّع كل فاتورة ببنودها هي بس", () => {
    const rows = attachLinesToInvoices([header("i1", "2026-12-10T10:00:00Z"), header("i2", "2026-12-11T10:00:00Z")], [line("i1", 50), line("i1", 60), line("i2", 70)], null);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.invoice_items).toHaveLength(2);
    expect(rows[1]!.invoice_items).toHaveLength(1);
  });

  it("بيحترم بداية الفترة", () => {
    const rows = attachLinesToInvoices([header("i1", "2026-11-01T10:00:00Z"), header("i2", "2026-12-11T10:00:00Z")], [line("i1", 50), line("i2", 70)], "2026-12-01T00:00:00.000Z");
    expect(rows.map((r) => r.id)).toEqual(["i2"]);
  });

  it("فاتورة من غير بنود في المخزن ما بتتضافش — ما نعرضش صفر بدل الحقيقة", () => {
    const rows = attachLinesToInvoices([header("i1", "2026-12-10T10:00:00Z")], [line("i2", 70)], null);
    expect(rows).toHaveLength(0);
  });

  it("مفيش بنود خالص → قايمة فاضية (الشاشة تسأل عن النت بدل ما تعرض أصفار)", () => {
    expect(attachLinesToInvoices([header("i1", "2026-12-10T10:00:00Z")], [], null)).toHaveLength(0);
    expect(attachLinesToInvoices([], [line("i1", 50)], null)).toHaveLength(0);
  });
});

describe("الاستعلام بيستعملها قبل ما يقول «محتاجة نت»", () => {
  it("data.ts بيجمّع من مخزن الجهاز قبل رمي NeedsConnectionError", () => {
    const src = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");
    const at = src.indexOf("export const invoicesWithLinesSinceQuery");
    const body = src.slice(at, at + 2600);
    expect(body).toContain("invoicesWithLinesFromDevice(");
  });
});
