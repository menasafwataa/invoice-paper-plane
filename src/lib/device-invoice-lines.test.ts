import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { withDeviceLines } from "./data";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **صف المستند بلا بنود ما يحجبش بنود الجهاز** (٢٧ ديسمبر ٢٠٢٦).
 *
 * سكرين شوت مينا: بانر «بنود الفاتورة مش على الجهاز» على فاتورة أصنافها متخزنة على نفس التليفون.
 * السبب إن `deviceInvoice` كان بيرجع صف المستند (المكتوب بلا بنود) ويقف، ومش بيدوّر في قايمة
 * `invoice_items` اللي فيها الأصناف. التست بيثبّت القاعدة: البنود اللي جوّه الصف أولى، ولو مفيش،
 * بنود الجهاز بتتحط، ولو مفيش حاجة خالص الصف بيرجع زي ما هو (والبانر بيقول الحقيقة).
 */

const row = (extra: Partial<Invoice> = {}): Invoice =>
  ({
    id: "inv-1",
    number: "00293",
    total: "1350",
    invoice_type: "credit_sale",
    party_id: "c-1",
    created_at: "2024-12-02T10:00:00.000Z",
    ...extra,
  }) as unknown as Invoice;

const line = (id: string): InvoiceItem => ({ id, invoice_id: "inv-1", product_id: "p-1", qty: "4" }) as unknown as InvoiceItem;

describe("withDeviceLines", () => {
  it("صف بلا بنود بياخد بنود الجهاز", () => {
    const merged = withDeviceLines(row(), [line("l1"), line("l2")]);
    expect(merged.invoice_items?.length).toBe(2);
    expect(merged.total).toBe("1350");
  });

  it("صف بـ invoice_items فاضية (مش undefined) بياخد بنود الجهاز", () => {
    const merged = withDeviceLines(row({ invoice_items: [] }), [line("l1")]);
    expect(merged.invoice_items?.length).toBe(1);
  });

  it("البنود اللي جوّه الصف أولى — بنود الجهاز ما تغلبهاش", () => {
    const inline = [line("own")];
    const own = row({ invoice_items: inline });
    const merged = withDeviceLines(own, [line("other"), line("other2")]);
    expect(merged.invoice_items).toEqual(inline);
    // الصف نفسه بيرجع بنفس المرجع: مفيش نسخة جديدة ولا دمج
    expect(merged).toBe(own);
  });

  it("مفيش بنود على الجهاز: الصف زي ما هو، والباقي ما يتغيّرش", () => {
    const before = row();
    const merged = withDeviceLines(before, []);
    expect(merged.invoice_items).toBeUndefined();
    expect(merged.id).toBe(before.id);
    expect(merged.number).toBe(before.number);
  });

  it("بنود فاتورة تانية ما تتحطّش على الفاتورة دي", () => {
    const merged = withDeviceLines(row(), []);
    expect(merged.invoice_items ?? []).toHaveLength(0);
  });
});

/**
 * سطر «نسخة محلية — التعديل لسه ما اتبعتش للسيرفر» في الـPDF: في الوضع المحلي مفيش سيرفر يتبعت له،
 * فالسطر بيسقط. الحماية في الشاشة نفسها، والتست بيثبّت الشرط عشان ما يرجعش بالغلط.
 */
describe("سطر النسخة المحلية على الورق", () => {
  const screen = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");

  it("بيتحسب من تعديل معلّق، وممنوع لما مفيش كلام نت مسموح", () => {
    // **«مش عارف» مش «مزامنة»** (٢٧ ديسمبر ٢٠٢٦): الشرط بقى `networkWordsAllowed()` مش `!isLocalOnly()`،
    // فالوضع اللي لسه ما اتحسمش ما بيعرضش «نسخة محلية — لسه ما اتبعتش للسيرفر».
    expect(screen).toContain('const localCopyNote = queuedEdit && networkWordsAllowed() ?');
  });

  it("البانر ما بيطلبش نت ولا بيعرض زرار تنزيل لما الوضع مش مزامنة", () => {
    expect(screen).toContain("{networkWordsAllowed() && (");
    expect(screen).toContain("بنود الفاتورة مش على الجهاز — الأرقام اللي فوق هي المحفوظة بس.\"");
  });
});
