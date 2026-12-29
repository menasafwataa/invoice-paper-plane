import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { statementRows } from "./accounting";
import { invoiceCash } from "./rep-settlement";
import type { Invoice } from "./types";

/**
 * **أجزاء مش مطابقة للمدفوع = مفيش تقسيم** (قرار الوالد، ٢٩ ديسمبر ٢٠٢٦).
 *
 * المستند القديم اللي اتسجل بأجزاء ١٠٠٠ ومدفوع ٧٠٠:
 *  · تقرير تسوية المندوب كان بيطالب بـ**١٠٠٠ كاش** (`cashPaid` بتقرا الأجزاء) بدل ٧٠٠؛
 *  · والكشف كان بيطبع تفصيل طرق بيجمع ١٠٠٠ تحت سطر ٧٠٠.
 * القاعدة الجديدة: التقسيم بيتقرا بس لما يجمّع `paid_amount` بالظبط؛ غير كده المبلغ الصح هو
 * `paid_amount` والتفصيل ما يتعرضش. **قراءة بس — مفيش رقم محفوظ بيتغيّر.**
 */
const base = {
  id: "inv-1",
  number: "7001",
  invoice_type: "credit_sale",
  party_id: "c1",
  party_name: "عميل",
  total: 1000,
  subtotal: 1000,
  paid_amount: 700,
  payment_recorded: true,
  created_at: "2026-12-29T09:00:00Z",
  invoice_items: [],
} as unknown as Invoice;

const parts = (cash: number, wallet: number) => [
  { method: "نقدي", amount: cash },
  { method: "محفظة إلكترونية", amount: wallet },
];

describe("تسوية المندوب: الكاش من الأجزاء", () => {
  it("أجزاء مطابقة: الكاش هو الجزء النقدي", () => {
    expect(invoiceCash({ ...base, paid_amount: 1000, paid_parts: parts(600, 400) } as Invoice)).toBe(600);
  });

  it("أجزاء مش مطابقة: المبلغ الصح هو المدفوع", () => {
    // أجزاء ١٠٠٠ ومدفوع ٧٠٠ — قبل الإصلاح كان بيرجّع ١٠٠٠.
    expect(invoiceCash({ ...base, paid_amount: 700, paid_parts: parts(600, 400) } as Invoice)).toBe(700);
  });

  it("بلا أجزاء: المدفوع كله (زي ما كان)", () => {
    expect(invoiceCash({ ...base, paid_amount: 700, paid_parts: null } as Invoice)).toBe(700);
  });
});

describe("كشف الحساب: التفصيل ما يتطبعش وهو غلط", () => {
  /**
   * الفاتورة بتطلع **سطرين** في الكشف: سطر الفاتورة وسطر «مدفوع مع الفاتورة». التفصيل بيتطبع على
   * سطر المدفوع، فالدالة بتجيب السطر ده بالتحديد — التست كان بياخد أول سطر بنفس المعرّف (سطر
   * الفاتورة) فما كانش بيلاقي تفصيل ولا مدفوع.
   */
  const row = (inv: Invoice) =>
    statementRows("c1", 0, [inv], [], "customer").find((r) => r.invoiceId === inv.id && r.credit > 0);

  it("أجزاء مطابقة: السطر بياخد التفصيل", () => {
    const r = row({ ...base, paid_amount: 1000, paid_parts: parts(600, 400) } as Invoice);
    expect(r?.parts?.length).toBe(2);
  });

  it("أجزاء مش مطابقة: السطر بيتطبع من غير تفصيل", () => {
    const r = row({ ...base, paid_amount: 700, paid_parts: parts(600, 400) } as Invoice);
    expect(r?.parts).toBeUndefined();
    expect(r?.credit).toBe(700);
  });
});

describe("شاشة الفاتورة: الحفظ مقفول والرسالة بالرقمين", () => {
  const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

  it("في علم واحد للأجزاء المش مطابقة", () => {
    expect(src).toMatch(/const partsMismatch = Math\.abs\(partsDiff\) > 0\.004;/);
  });

  it("كل زرار حفظ بيتقفل بيه", () => {
    const saveButtons = src.match(/onClick=\{save\}[^>]*>/g) ?? [];
    expect(saveButtons.length).toBeGreaterThan(0);
    for (const button of saveButtons) expect(button).toContain("partsMismatch");
  });

  it("الرسالة بتقول الأجزاء والمدفوع والفرق", () => {
    expect(src).toMatch(/الأجزاء \{v0\} والمدفوع \{v1\} — الفرق \{v2\}/);
  });
});
