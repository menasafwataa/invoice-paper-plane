import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { taxOnInvoice } from "./accounting";

/**
 * **الضريبة اتشالت من البرنامج** (قرار مينا، ١٩ ديسمبر ٢٠٢٦): مفيش سطر ضريبة على الفواتير الجديدة،
 * مفيش نسبة، مفيش رقم ضريبي في الإعدادات ولا في الهيدر المطبوع. الإجمالي = البنود − الخصم.
 *
 * **والفواتير القديمة ما بتتغيّرش**: أي فاتورة محفوظة فيها سطر ضريبة بتفضل بمبلغها زي ما هو — قراءة
 * السطر القديم لسه شغالة (`taxOnInvoice`)، واللي اتشال هو **إنشاء** ضريبة جديدة.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("الضريبة مش بتتحسب على فاتورة جديدة", () => {
  it("شاشة الفاتورة مابتضيفش سطر ضريبة ولا بتقرا نسبة", () => {
    const invoice = read("src/routes/_authenticated/new-invoice.tsx");
    expect(invoice).not.toContain("taxCharge(");
    expect(invoice).not.toContain("taxAmount(");
    expect(invoice).not.toContain("rememberTaxRate(");
    expect(invoice).not.toContain("نسبة الضريبة");
  });

  it("الإعدادات مفيها رقم ضريبي", () => {
    const settings = read("src/routes/_authenticated/settings.tsx");
    expect(settings).not.toContain("savedTaxNumber");
    expect(settings).not.toContain("rememberTaxNumber");
    expect(settings).not.toContain("الرقم الضريبي");
  });

  it("الطباعة مابتضيفش ضريبة على الفاتورة", () => {
    const share = read("src/lib/share.ts");
    // الورق بيطبع **سطر ضريبة قديم محفوظ** بمبلغه (فواتير قبل القرار) — وده مقصود. اللي ممنوع إنه
    // يحسب ضريبة جديدة أو يقرا نسبة.
    expect(share).not.toContain("taxCharge(");
    expect(share).not.toContain("rememberTaxRate(");
    // ⚠️ **سؤال مفتوح** (١٩ ديسمبر ٢٠٢٦): `savedTaxNumber()` لسه بتتطبع في هيدر الورق. الرقم الضريبي
    // بتاع المحل مش ضريبة الفاتورة، ومين قال «شيل الضريبة من الفواتير خالص» — يعني المبلغ والنسبة.
    // الحقل اتشال من الإعدادات، فالرقم اللي بيطبع بقى محفوظ قديم مفيش طريقة تتغيّر. مستني قرار:
    // يتشال من الهيدر كمان ولا يفضل؟
  });
});

describe("فاتورة قديمة فيها ضريبة بتفضل بأرقامها", () => {
  it("مبلغ الضريبة المخزّن على الفاتورة بيتقري زي ما هو", () => {
    const old = { extra_charges: [{ name: "ضريبة 14%", amount: 140 }] };
    expect(taxOnInvoice(old)).toBe(140);
  });

  it("سطر ضريبة بنسبة مش مكتوبة (فاتورة مستوردة) بيتقري برضه", () => {
    expect(taxOnInvoice({ extra_charges: [{ name: "ضريبة القيمة المضافة", amount: 37.5 }] })).toBe(37.5);
  });

  it("فاتورة من غير ضريبة = صفر، مش رقم مخترع", () => {
    expect(taxOnInvoice({ extra_charges: [{ name: "شحن", amount: 50 }] })).toBe(0);
  });
});
