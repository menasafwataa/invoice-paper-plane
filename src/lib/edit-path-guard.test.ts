import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * حارس مسار التعديل وقراءة الفاتورة (٢٠ ديسمبر ٢٠٢٦).
 *
 * مينا: (١) فاتورة محفوظة بتفتح على «الفاتورة لسه بتتقرا من الجهاز» وبتفضل كده للأبد،
 * (٢) داس تعديل ففتحت **فاتورة جديدة فاضية** — أخطر من الأول لأنه ممكن يمسح بنود الفاتورة.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("شاشة الفاتورة: سطر الانتظار ما يعلّقش", () => {
  const src = read("src/routes/_authenticated/invoice.$id.tsx");

  /**
   * **التست ده كان بيدوّر على كود اتشال** (٢٤ ديسمبر ٢٠٢٦): كان بيتأكد إن السطر فيه
   * `setTimeout(() => setReadTimedOut(true), 2000)`، والمهلة اتنقلت لهوك `useReadTimeout` بعد ما
   * السطر فضل معلّق مع مينا. السلوك نفسه متغطي في `read-timeout.test.ts`؛ اللي بيتأكد هنا إن
   * الشاشة **بتستعمل** الهوك بمهلة ثانيتين — مش نص الكود الداخلي بتاعه.
   */
  it("بتستعمل مهلة القراءة (ثانيتين) من الهوك", () => {
    expect(src).toContain("useReadTimeout(id, 2000)");
  });

  it("مفيش سطر انتظار على الشاشة — الفاتورة بتفتح باللي على الجهاز (٢٩ ديسمبر ٢٠٢٦)", () => {
    // مينا: «مش عاوز الرسالة دي»، والقاعدة بقت أوسع: صفر حالات انتظار ظاهرة في البرنامج.
    expect(src).toContain("if (invoiceRead.isPending && !readTimedOut && !gaveUp)");
    expect(src).not.toContain("البنود لسه بتتقرا —");
  });

  it("الفاتورة الغايبة ليها رسالة وزرار رجوع", () => {
    expect(src).toContain("الفاتورة مش موجودة على الجهاز");
    expect(src).toContain('to="/invoices"');
  });
});

describe("مسار التعديل ما يفتحش شاشة فاضية", () => {
  const src = read("src/routes/_authenticated/new-invoice.tsx");

  it("بوابة على الفاتورة الغايبة + مهلة ٢ ثانية + رجوع", () => {
    expect(src).toContain("if (edit && !editing) {");
    expect(src).toContain("setTimeout(() => setEditWaited(true), 2000)");
    expect(src).toContain("الفاتورة مش موجودة على الجهاز — مش هينفع تتعدّل من غيره");
    expect(src).toContain('navigate({ to: "/invoice/$id", params: { id: edit } })');
  });

  it("التعديل من غير بنود: بيشتغل على الرأس بس، ومش بيمسح الأصناف", () => {
    // مفيش منع (قاعدة مينا: كل حاجة أوفلاين) — تحذير + حفظ للرأس لوحده.
    expect(src).toContain("const linesUnknown =");
    expect(src).toContain("التعديل ده بيحفظ الرأس بس");
    expect(src).toContain("if (editing && linesUnknown) {");
    expect(src).toContain("اتحفظ تعديل الرأس على الجهاز — البنود زي ما هي");
    // والحفظ ما بيعدّيش على مسار تعديل البنود في الحالة دي.
    const headerBranch = src.slice(src.indexOf("if (editing && linesUnknown) {"));
    expect(headerBranch.indexOf("return;")).toBeGreaterThan(0);
    expect(headerBranch.indexOf("return;")).toBeLessThan(headerBranch.indexOf("updateInvoice("));
  });

  it("زرار التعديل في شاشة الفاتورة بيبعت المعرّف في مسار التحرير", () => {
    const detail = read("src/routes/_authenticated/invoice.$id.tsx");
    expect(detail).toContain("search: { type: kindOf(invoice.invoice_type), edit: invoice.id }");
  });
});

describe("الشريط الأحمر مش في أي شاشة في الوضع المحلي", () => {
  it("الشل بيخفيه في الوضع المحلي", () => {
    const route = read("src/routes/_authenticated/route.tsx");
    expect(route).toContain("refusedDocs > 0 && !isLocalOnly()");
  });

  it("وشاشة الفواتير مفيهاش البانر أصلًا", () => {
    expect(read("src/routes/_authenticated/invoices.tsx")).not.toContain("<RefusedWritesBanner />");
  });
});
