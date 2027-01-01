import { describe, expect, it } from "vitest";

/**
 * **بنود الفاتورة اللي في الطابور بتطلع في الملف** (٢٨ ديسمبر ٢٠٢٦، بوابة: ١٦ فاتورة محلية —
 * `L-CS-66719` لحد `L-CS-66737` — مستنداتها على الجهاز ببنودها، وملف التصدير فيهم صفر صفوف).
 *
 * الفاتورة المحلية بنودها في صف الطابور (`q.items`)، والتصدير كان بيجمع من صفوف المستندات بس.
 */
describe("بنود الطابور في التصدير", () => {
  it("بند من صف طابور بيطلع مربوط بمعرّف فاتورته", async () => {
    const { invoiceItemsFromQueue } = await import("./backup");
    const rows = invoiceItemsFromQueue([
      { localId: "L1", invoice: { id: "L1" }, items: [{ id: "it1", qty: 2, price: 50 }] },
      { localId: "L2", invoice: { id: "L2" }, items: [{ invoice_id: "L2", id: "it2" }] },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ invoice_id: "L1", id: "it1", qty: 2 });
    expect(rows[1]).toMatchObject({ invoice_id: "L2", id: "it2" });
  });

  it("صف تعديل مش فاتورة جديدة ما بيضيفش بنود", async () => {
    const { invoiceItemsFromQueue } = await import("./backup");
    expect(invoiceItemsFromQueue([{ localId: "E1", kind: "update", invoice: { id: "E1" }, items: [{ id: "x" }] }])).toEqual([]);
  });

  it("فاتورة في الطابور بلا معرّف على الرأس بتاخد معرّف الصف", async () => {
    const { invoiceItemsFromQueue } = await import("./backup");
    const rows = invoiceItemsFromQueue([{ localId: "L9", invoice: {}, items: [{ id: "a", qty: 1 }] }]);
    expect(rows[0]).toMatchObject({ invoice_id: "L9", id: "a" });
  });
});
