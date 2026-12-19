import { describe, expect, it } from "vitest";
import { remapIds } from "./backup-remap";

/**
 * **الفرع صف في الملف، فمراجعه لازم تتحوّل معاه** (١٩ ديسمبر ٢٠٢٦).
 *
 * `branches` بتتصدّر وبتترجع، فصفوفها بتاخد معرّفات جديدة. `branch_id` كان مستثنى من الترقيم زي
 * `company_id`/`user_id` — وده غلط: الفرع صف في الملف نفسه. النتيجة على حساب جديد: فواتير ومخزون
 * بيشاوروا على فرع مش موجود ⇒ **المخزون يطلع صفر والفاتورة بلا فرع**، والاسترجاع يبان ناجح.
 */
const FILE = {
  branches: [{ id: "b-old", name: "الرئيسي" }],
  invoices: [{ id: "i-old", number: "INV-1", branch_id: "b-old", party_id: "c-old", total: 190 }],
  invoice_items: [{ id: "it-old", invoice_id: "i-old", product_id: "p-old", branch_id: "b-old", qty: 1 }],
  payments: [{ id: "pay-old", party_id: "c-old", invoice_id: "i-old", branch_id: "b-old", amount: 80 }],
  product_stock: [{ id: "ps-old", product_id: "p-old", warehouse_id: "w-old", branch_id: "b-old", qty: 8 }],
  products: [{ id: "p-old", name: "شاي" }],
  customers: [{ id: "c-old", name: "أحمد", opening_balance: 40 }],
  warehouses: [{ id: "w-old", name: "المخزن" }],
};

describe("ترقيم مراجع الفرع مع الصف", () => {
  const out = remapIds(FILE).data as Record<string, Array<Record<string, unknown>>>;
  const newBranch = out["branches"]![0]!["id"] as string;

  it("الفرع نفسه خد معرّف جديد", () => {
    expect(newBranch).not.toBe("b-old");
  });

  it("كل branch_id في الملف بيشاور على الفرع الجديد", () => {
    for (const table of ["invoices", "invoice_items", "payments", "product_stock"]) {
      expect(out[table]![0]!["branch_id"], table).toBe(newBranch);
    }
  });

  it("المراجع التانية لسه بتتحوّل (مش بنصلح حاجة ونكسر حاجة)", () => {
    expect(out["invoices"]![0]!["party_id"]).toBe(out["customers"]![0]!["id"]);
    expect(out["invoice_items"]![0]!["invoice_id"]).toBe(out["invoices"]![0]!["id"]);
    expect(out["invoice_items"]![0]!["product_id"]).toBe(out["products"]![0]!["id"]);
    expect(out["product_stock"]![0]!["warehouse_id"]).toBe(out["warehouses"]![0]!["id"]);
    expect(out["payments"]![0]!["invoice_id"]).toBe(out["invoices"]![0]!["id"]);
  });

  it("فرع مش موجود في الملف: القيمة تفضل زي ما هي", () => {
    const res = remapIds({ invoices: [{ id: "i1", branch_id: "b-missing" }] }).data as Record<string, Array<Record<string, unknown>>>;
    expect(res["invoices"]![0]!["branch_id"]).toBe("b-missing");
  });
});
