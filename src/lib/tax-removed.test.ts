import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { taxOnInvoice } from "./accounting";
import { stripComments } from "@/test/strip-comments";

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
    expect(stripComments(invoice)).not.toContain("taxCharge(");
    expect(stripComments(invoice)).not.toContain("taxAmount(");
    expect(stripComments(invoice)).not.toContain("rememberTaxRate(");
    expect(stripComments(invoice)).not.toContain("نسبة الضريبة");
  });

  it("الإعدادات مفيها رقم ضريبي", () => {
    const settings = read("src/routes/_authenticated/settings.tsx");
    expect(stripComments(settings)).not.toContain("savedTaxNumber");
    expect(stripComments(settings)).not.toContain("rememberTaxNumber");
    expect(stripComments(settings)).not.toContain("الرقم الضريبي");
  });

  it("الطباعة مابتضيفش ضريبة على الفاتورة", () => {
    const share = read("src/lib/share.ts");
    // الورق بيطبع **سطر ضريبة قديم محفوظ** بمبلغه (فواتير قبل القرار) — وده مقصود. اللي ممنوع إنه
    // يحسب ضريبة جديدة أو يقرا نسبة.
    expect(stripComments(share)).not.toContain("taxCharge(");
    expect(stripComments(share)).not.toContain("rememberTaxRate(");
    // **الرقم الضريبي اتشال من الهيدر كمان** (قرار مينا، ١٩ ديسمبر ٢٠٢٦): الحقل اتشال من الإعدادات،
    // ورقم ضريبي على ورقة مالهاش ضريبة لبس. مفيش `savedTaxNumber` في الورق خلاص.
    expect(stripComments(share)).not.toContain("savedTaxNumber");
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
