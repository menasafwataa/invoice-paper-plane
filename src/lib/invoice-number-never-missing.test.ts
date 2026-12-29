import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **مفيش فاتورة بلا رقم** (٢٩ ديسمبر ٢٠٢٦، مراجعة الفلوس: ٢٢ فاتورة في أسبوع بلا رقم).
 *
 * `paperNumber()` كانت بترجّع `null` لو صف الفريق مش محمّل (`!me`) — والوضع المحلي مالوش سيرفر
 * يجيب منه الفريق، فالورقة تطلع «مسودة» والمستند يتسجل بلا رقم. `takeInvoiceNumber` بتدّي رقم محلي
 * لما مفيش بلوك، فمش محتاجة `me`.
 */
const SRC = stripComments(readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8"));

describe("ترقيم الفاتورة", () => {
  it("غياب صف الفريق مش سبب لفاتورة بلا رقم", () => {
    expect(SRC).not.toContain("if (!uid || !me) return null;");
    expect(SRC).toContain("const repCode = me?.rep_code ?? null;");
    expect(SRC).toContain("takeInvoiceNumber(uid, wanted, repCode)");
  });

  it("والجهاز بيدّي رقم محلي لما مفيش بلوك", () => {
    const numbers = readFileSync(resolve(process.cwd(), "src/lib/invoice-numbers.ts"), "utf8");
    expect(numbers).toContain("if (!first) {");
    expect(numbers).toContain("return takeLocalNumber(userId, type)");
  });
});
