import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * التعديل التاني أوفلاين لازم يبعت في `before` حالة السيرفر، مش الحالة اللي على الشاشة.
 *
 * `deviceInvoice` (data.ts:2396) بيحط تعديل الطابور فوق النسخة المحفوظة، فـ `editing` في شاشة
 * التعديل هي نفسها نتيجة التعديل الأول. لما `before` يتبني منها، فرق التعديل الأول يضيع من
 * رصيد العميل. (مينا، ٢٠ ديسمبر ٢٠٢٦)
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("طابور التعديل و before", () => {
  const src = read("src/routes/_authenticated/new-invoice.tsx");

  it("بيبعت الحالة الأصلية من سطر الطابور القديم لو موجود", () => {
    expect(src).toMatch(/\(queued\?\.before as never\) \?\?/);
  });

  it("مسار «التعديل ما جالهوش رد» بيبعت before كمان", () => {
    const call = src.match(/enqueueInvoiceUpdate\(uid, editing\.id, editAttempt\.current[\s\S]{0,700}?\);/);
    expect(call?.[0]).toBeTruthy();
    expect(call![0]).toMatch(/prior\?\.before/);
  });
});
