import { describe, expect, it } from "vitest";
import { backupNumbers, moneyMismatches, numbersDiff, numbersLines } from "./backup-numbers";

/**
 * أرقام النسخة الاحتياطية: عدد صفوف ومجموع الفلوس لكل جدول.
 *
 * «النسخة شكلها تمام» مش تحقق. التحقق إن أعداد الصفوف ومجاميع الفلوس في الملف تطابق اللي على الجهاز
 * واللي على السيرفر — وده اللي بيتطبع في التقرير قبل أي استرجاع (م١ من خطة «محلي بالكامل»).
 */

const file = {
  _meta: { exported_at: "2026-12-16T10:00:00Z", version: 2, complete: true },
  invoices: [
    { id: "i1", total: 100, paid_amount: 100 },
    { id: "i2", total: "250.50", paid_amount: 0 },
  ],
  invoice_items: [{ total: 100 }, { total: 250.5 }],
  payments: [{ amount: 75 }, { amount: "25" }],
  expenses: [],
  products: [{ qty: 10, cost_price: 5 }, { qty: 2 }],
  stock_movements: [{ delta: 10 }, { delta: -4 }, { delta: "2.5" }],
  customers: [{ name: "أ" }],
};

describe("أرقام النسخة", () => {
  it("بيعدّ صفوف كل جدول", () => {
    const n = backupNumbers(file);
    expect(n.rows["invoices"]).toBe(2);
    expect(n.rows["expenses"]).toBe(0);
    expect(n.rows["customers"]).toBe(1);
    expect(n.totalRows).toBe(2 + 2 + 2 + 0 + 2 + 3 + 1);
  });

  it("بيجمع الفلوس من الأرقام والنصوص الرقمية", () => {
    const n = backupNumbers(file);
    expect(n.money["invoices.total"]).toBe(350.5);
    expect(n.money["invoices.paid_amount"]).toBe(100);
    expect(n.money["payments.amount"]).toBe(100);
    expect(n.money["stock_movements.delta"]).toBe(8.5);
  });

  // **تغيير متعمد (١٨ ديسمبر ٢٠٢٦)**: التكلفة وأسعار البيع بقت داخلة في التحقق. قبل كده ملف
  // صفّر التكلفة (٥,٢٥٠ ج) والأسعار كان بيطلع «النسخة مطابقة».
  it("بيجمع التكلفة وأسعار البيع، وما بيقعش على قيمة مش رقم", () => {
    const n = backupNumbers({ products: [{ qty: 10, cost_price: 5, sale_price: 9 }, { qty: "x" }] });
    expect(n.money["products.cost_price"]).toBe(5);
    expect(n.money["products.sale_price"]).toBe(9);
    expect(n.money["products.qty"]).toBe(10);
  });

  it("الرصيد الافتتاحي داخل التحقق — ملف صفّره مش «مطابق»", () => {
    // الملف ده بيطابق في عدد الصفوف وفي كل أعمدة الفواتير، والفرق كله في أرصدة العملاء الافتتاحية.
    // قبل الإصلاح كان التحقق بيقول «مطابق» وكل رصيد في البرنامج اتحرك.
    const real = backupNumbers({ customers: [{ opening_balance: 250 }, { opening_balance: 500 }] });
    const zeroed = backupNumbers({ customers: [{ opening_balance: 0 }, { opening_balance: 0 }] });
    expect(real.money["customers.opening_balance"]).toBe(750);
    expect(zeroed.money["customers.opening_balance"]).toBe(0);
    expect(numbersDiff(real, zeroed).join("\n")).toContain("customers.opening_balance");
    // والحد الائتماني كمان.
    expect(backupNumbers({ customers: [{ credit_limit: 1000 }] }).money["customers.credit_limit"]).toBe(1000);
    expect(backupNumbers({ suppliers: [{ opening_balance: -300 }] }).money["suppliers.opening_balance"]).toBe(-300);
  });

  it("مقارنة فلوس الحذف: نفس العدد بمبالغ مختلفة = مش تطابق", () => {
    // الملف والحساب بنفس عدد الفواتير، والفرق كله في المبلغ. بوابة الحذف كانت بتعدّيها.
    const file = { invoices: [{ total: 100 }, { total: 250 }], customers: [{ opening_balance: 0 }] };
    const server = new Map([
      ["invoices.total", 450],
      ["customers.opening_balance", 0],
    ]);
    expect(moneyMismatches(file, server)).toEqual(["invoices.total: الملف 350 / الحساب 450"]);
    // نفس الأرقام: مفيش اتهام.
    expect(moneyMismatches(file, new Map([["invoices.total", 350]]))).toEqual([]);
    // السؤال ما اتسألش: مفيش اتهام ومفيش تطمين — الشاشة هي اللي بتقول إن التحقق مش متاح.
    expect(moneyMismatches(file, null)).toEqual([]);
    // عمود فلوس في الملف مش من ضمن اللي القاعدة بتفحصه (شيكات مثلاً) **ما يوقفش الحذف**.
    const withCheques = { ...file, cheques: [{ amount: 500 }] };
    expect(moneyMismatches(withCheques, new Map([["invoices.total", 350]]))).toEqual([]);
    // بس عمود القاعدة شايفه والملف ناقصه ⇒ فرق (الملف مش شايل الفلوس).
    expect(moneyMismatches({ invoices: [] }, new Map([["invoices.total", 350]]))).toEqual([
      "invoices.total: الملف 0 / الحساب 350",
    ]);
  });

  it("بيطلّع سطور التقرير بالعربي", () => {
    const lines = numbersLines(backupNumbers(file));
    expect(lines.join("\n")).toContain("invoices");
    expect(lines.length).toBeGreaterThan(0);
  });

  it("الفروق بتظهر بالاسم والقيمتين", () => {
    const a = backupNumbers({ invoices: [{ total: 100 }] });
    const b = backupNumbers({ invoices: [{ total: 100 }, { total: 50 }] });
    const diff = numbersDiff(a, b);
    expect(diff.join("\n")).toContain("invoices: 1 → 2");
    expect(diff.join("\n")).toContain("invoices.total: 100 → 150");
  });

  it("ملف فاضي أو مش نسخة ما بيوقعش", () => {
    expect(backupNumbers({}).totalRows).toBe(0);
    expect(backupNumbers({ _meta: {} }).rows).toEqual({});
  });
});
