import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveEditTarget, withLinesFromMirror } from "./edit-target";
import type { Invoice } from "./types";

/**
 * حارس «التعديل بيفتح بالبيانات» (٢٠ ديسمبر ٢٠٢٦، مينا): الفاتورة بتفتح عادي في شاشة العرض، والتعديل
 * بيقول «مش موجودة على الجهاز».
 */
const inv = (id: string, extra: Partial<Invoice> = {}) =>
  ({ id, number: id, invoice_type: "cash_sale", party_id: "p1", party_name: "عميل", total: 100, invoice_items: [{ id: "l1" }], ...extra }) as unknown as Invoice;

describe("مصدر الفاتورة في مسار التعديل", () => {
  it("بيفتح من نداء الفاتورة زي شاشة العرض", () => {
    const target = resolveEditTarget({ id: "inv-1", cached: inv("inv-1") });
    expect(target?.id).toBe("inv-1");
  });

  it("ولو النداء فاضي: من الطابور، أو القايمة، أو نسخة الجهاز", () => {
    expect(resolveEditTarget({ id: "inv-1", cached: null, queued: [inv("inv-1")] })?.id).toBe("inv-1");
    expect(resolveEditTarget({ id: "inv-1", cached: null, list: [inv("inv-1")] })?.id).toBe("inv-1");
    expect(resolveEditTarget({ id: "inv-1", cached: null, saved: [inv("inv-1")] })?.id).toBe("inv-1");
    expect(resolveEditTarget({ id: "inv-1", cached: null, entry: inv("inv-1") })?.id).toBe("inv-1");
  });

  /**
   * **النسخة اللي معاها بنود أولى** (٢٧ ديسمبر ٢٠٢٦): صف المستند كان بيكسب وهو بلا بنود، فشاشة
   * التعديل تفتح على «القطع ٠ والإجمالي ٠» والبنود موجودة على الجهاز.
   */
  it("صف المستند بلا بنود ما يغلبش نسخة فيها بنود", () => {
    const bare = { id: "a", total: "1350", invoice_items: [] } as never;
    const withLines = { id: "a", total: "1350", invoice_items: [{ id: "l1", invoice_id: "a", qty: "4", price: "337.5" }] } as never;
    const picked = resolveEditTarget({ id: "a", entry: bare, list: [withLines] });
    expect(picked).toBe(withLines);
    expect(picked?.invoice_items?.length).toBe(1);
  });

  it("ولو مفيش نسخة فيها بنود: الفاتورة بتفتح زي ما هي", () => {
    const bare = { id: "a", total: "1350", invoice_items: [] } as never;
    const picked = resolveEditTarget({ id: "a", entry: bare });
    expect(picked).toBe(bare);
  });

  it("ما بيرجّعش فاتورة تانية بنفس الاسم", () => {
    expect(resolveEditTarget({ id: "inv-2", cached: inv("inv-1"), list: [inv("inv-1")] })).toBeNull();
  });

  it("البنود بتتجاب من الميرور لما الفاتورة تيجي من غيرها", () => {
    const bare = inv("inv-1", { invoice_items: [] as never });
    const merged = withLinesFromMirror(bare, [
      { id: "l1", invoice_id: "inv-1" },
      { id: "l2", invoice_id: "other" },
    ]);
    expect(merged.invoice_items).toHaveLength(1);
  });
});

describe("شاشة التعديل", () => {
  const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

  it("بتقرا الفاتورة من نفس مصادر شاشة العرض (نداء + طابور + قايمة + نسخة الجهاز)", () => {
    expect(src).toContain("resolveEditTarget({ id: edit, cached: editTarget, queued: queuedForEdit, list: listForEdit })");
    expect(src).toContain("readOfflineEntry<Invoice>(`invoice:${edit}`)");
    expect(src).toContain("const editing = edit ? (resolvedEdit ?? deviceEdit ?? null) : null;");
  });

  it("رسالة «مش موجودة» بعد مهلة، مش على أول رندر", () => {
    expect(src).toContain("if (edit && !editing) {");
    expect(src).toContain("setTimeout(() => setEditWaited(true), 2000)");
    expect(src).toContain("editWaited ?");
  });
});
