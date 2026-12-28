import { describe, expect, it } from "vitest";
import type { InvoiceItem } from "./types";

/**
 * **اتحاد البنود: القايمة والمستندات** (٢٨ ديسمبر ٢٠٢٦، بوابة: ١٦ فاتورة محلية بلا بنود في التصدير).
 *
 * القارئ كان بياخد بنود المستندات بس لو قايمة `invoice_items` فاضية. القايمة فيها ٥٤٬٢٨٧ سطر،
 * فبنود الـ١٦ فاتورة المحلية (اللي في المستندات بس) اتخطّت.
 */
describe("اتحاد بنود الفواتير", () => {
  it("سطور القايمة بتفضل، وسطور المستند بتتضاف للفاتورة اللي مش في القايمة", async () => {
    const { unionInvoiceLines } = await import("./invoice-lines-union");
    const list = [{ id: "s1", invoice_id: "S-1", qty: 2, price: 100 }] as unknown as InvoiceItem[];
    const docs: Array<{ id?: string | null; invoice_items?: InvoiceItem[] | null }> = [
      { id: "S-1", invoice_items: [{ id: "s1", invoice_id: "S-1", qty: 2, price: 100 }] as unknown as InvoiceItem[] },
      { id: "L-16719", invoice_items: [{ id: "l1", qty: 1, price: 530 }] as unknown as InvoiceItem[] },
    ];
    const out = unionInvoiceLines(list, docs);
    expect(out).toHaveLength(2);
    expect(out.map((l) => (l as { id: string }).id)).toEqual(["s1", "l1"]);
    expect(out[1]).toMatchObject({ id: "l1", invoice_id: "L-16719" });
  });

  it("نفس السطر في القايمة والمستند ما بيتكررش", async () => {
    const { unionInvoiceLines } = await import("./invoice-lines-union");
    const out = unionInvoiceLines(
      [{ id: "x", invoice_id: "A" }] as unknown as InvoiceItem[],
      [{ id: "A", invoice_items: [{ id: "x" }] as unknown as InvoiceItem[] }],
    );
    expect(out).toHaveLength(1);
  });

  it("مستند بلا بنود ما بيضيفش حاجة", async () => {
    const { unionInvoiceLines } = await import("./invoice-lines-union");
    expect(
      unionInvoiceLines([], [
        { id: "A", invoice_items: [] },
        { id: "B", invoice_items: null },
      ]),
    ).toEqual([]);
  });
});
