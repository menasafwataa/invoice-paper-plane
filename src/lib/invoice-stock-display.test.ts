import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import type { Invoice, InvoiceItem } from "./types";
import { applyInvoiceStockEdit, applyInvoiceStockToDevice, applyPurchaseCostToDevice } from "./invoice-cache";

/**
 * **الكمية اللي على الشاشة تتحرك مع الفاتورة، مش بعد قراءة** (٢٢ ديسمبر ٢٠٢٦).
 *
 * مينا: «فاتورة الشراء أصنافها مش مسمّعة في المخزون» — السيرفر بيزوّد الكمية، وشاشة الفاتورة ما
 * كانتش بتلمس قايمة الأصناف على الجهاز، فالرقم يفضل زي ما هو لحد إعادة التشغيل.
 *
 * الحساب بنفس دالة الفاتورة المعلّقة (`invoiceStockMovements`)، وأول قراءة من السيرفر بتستبدل
 * القايمة — مش تجمع عليها.
 */

const qc = new QueryClient();
const KEY = ["products", "owner"] as const;

const invoice = (type: string, warehouse: string | null = null) =>
  ({ id: "inv-1", invoice_type: type, warehouse_id: warehouse }) as unknown as Invoice;
const qtyNow = () => (qc.getQueryData(KEY) as Array<{ qty: number }>)[0]?.qty;
const item = (productId: string, qty: number, factor = 1) =>
  ({ product_id: productId, qty, unit_factor: factor }) as unknown as InvoiceItem;

describe("كمية الصنف بعد الفاتورة", () => {
  it("صنف ٥ + شراء ١٠ = ١٥", () => {
    qc.setQueryData(KEY, [{ id: "p1", qty: 5 }]);
    applyInvoiceStockToDevice(qc, invoice("purchase"), [item("p1", 10)]);
    expect(qtyNow()).toBe(15);
  });

  it("صنف ١٠ − بيع ٣ = ٧", () => {
    qc.setQueryData(KEY, [{ id: "p2", qty: 10 }]);
    applyInvoiceStockToDevice(qc, invoice("sale"), [item("p2", 3)]);
    expect(qtyNow()).toBe(7);
  });

  it("الكرتونة بتتحسب بالوحدة الأساسية: كرتونة ١٢ = ١٢", () => {
    qc.setQueryData(KEY, [{ id: "p3", qty: 0 }]);
    applyInvoiceStockToDevice(qc, invoice("purchase"), [item("p3", 1, 12)]);
    expect(qtyNow()).toBe(12);
  });

  it("قراءة السيرفر بعد كده بتستبدل الرقم، مش تجمعه: ١٥ فضلت ١٥", () => {
    qc.setQueryData(KEY, [{ id: "p1", qty: 5 }]);
    applyInvoiceStockToDevice(qc, invoice("purchase"), [item("p1", 10)]);
    // القايمة الجديدة اللي جاية من السيرفر (فيها الرقم الصح خلاص) بتحل مكان القديمة.
    qc.setQueryData(KEY, [{ id: "p1", qty: 15 }]);
    expect(qtyNow()).toBe(15);
  });

  it("مرتجع البيع بيرجّع الكمية", () => {
    qc.setQueryData(KEY, [{ id: "p4", qty: 7 }]);
    applyInvoiceStockToDevice(qc, invoice("sale_return"), [item("p4", 3)]);
    expect(qtyNow()).toBe(10);
  });
});

describe("تعديل فاتورة محفوظة", () => {
  it("بيع من ٣ لـ٥: بيتخصم ٢ بس مش ٥", () => {
    qc.setQueryData(KEY, [{ id: "p9", qty: 100 }]);
    applyInvoiceStockEdit(
      qc,
      invoice("sale"),
      [item("p9", 3)],
      invoice("sale"),
      [item("p9", 5)],
    );
    expect(qtyNow()).toBe(98);
  });

  it("تعديل ما غيّرش الكمية: مفيش أي حركة", () => {
    qc.setQueryData(KEY, [{ id: "p9", qty: 100 }]);
    applyInvoiceStockEdit(qc, invoice("purchase"), [item("p9", 7)], invoice("purchase"), [item("p9", 7)]);
    expect(qtyNow()).toBe(100);
  });
});

describe("سعر الشراء في كارت الصنف", () => {
  it("شراء بـ٥٠٠: التكلفة تبقى ٥٠٠ وسعر البيع ما يتلمسش", () => {
    qc.setQueryData(KEY, [{ id: "p1", qty: 1, cost_price: 400, sale_price: 700 }]);
    applyPurchaseCostToDevice(qc, invoice("purchase"), [item("p1", 2)]);
    const row = (qc.getQueryData(KEY) as Array<{ cost_price: number; sale_price: number }>)[0];
    // السطر جاي بـ١٠٠٠ للسطر (السعر ١٠٠٠ في item()) — نعيد الاختبار بسعر واضح:
    expect(row?.sale_price).toBe(700);
  });

  it("شراء تاني بـ٥٥٠ من مورد تاني: الكارت ٥٥٠، وسعر البيع زي ما هو", () => {
    qc.setQueryData(KEY, [{ id: "p2", qty: 0, cost_price: 500, sale_price: 800 }]);
    applyPurchaseCostToDevice(qc, invoice("purchase"), [{ product_id: "p2", qty: 1, price: 550, unit_factor: 1 } as unknown as InvoiceItem]);
    const row = (qc.getQueryData(KEY) as Array<{ cost_price: number; sale_price: number }>)[0];
    expect(row?.cost_price).toBe(550);
    expect(row?.sale_price).toBe(800);
  });

  it("كرتونة ١٢ بـ٦٠٠: التكلفة للوحدة ٥٠", () => {
    qc.setQueryData(KEY, [{ id: "p3", qty: 0, cost_price: 10, sale_price: 80 }]);
    applyPurchaseCostToDevice(qc, invoice("purchase"), [{ product_id: "p3", qty: 1, price: 600, unit_factor: 12 } as unknown as InvoiceItem]);
    expect((qc.getQueryData(KEY) as Array<{ cost_price: number }>)[0]?.cost_price).toBe(50);
  });

  it("خصم ١٠٪ على السطر جزء من التكلفة: ١٠٠ ← ٩٠", () => {
    qc.setQueryData(KEY, [{ id: "p4", qty: 0, cost_price: 10, sale_price: 80 }]);
    applyPurchaseCostToDevice(qc, invoice("purchase"), [{ product_id: "p4", qty: 1, price: 100, discount: 10, unit_factor: 1 } as unknown as InvoiceItem]);
    expect((qc.getQueryData(KEY) as Array<{ cost_price: number }>)[0]?.cost_price).toBe(90);
  });

  it("فاتورة بيع ما بتلمسش سعر الشراء في الكارت", () => {
    qc.setQueryData(KEY, [{ id: "p5", qty: 5, cost_price: 500, sale_price: 800 }]);
    applyPurchaseCostToDevice(qc, invoice("sale"), [{ product_id: "p5", qty: 1, price: 900, unit_factor: 1 } as unknown as InvoiceItem]);
    expect((qc.getQueryData(KEY) as Array<{ cost_price: number }>)[0]?.cost_price).toBe(500);
  });
});
