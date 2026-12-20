import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **الفاتورة المحلية هي الفاتورة العادية** (٢٠ ديسمبر ٢٠٢٦، مينا: «أي شاشة محتاجة نت = عيب»).
 *
 * في الشركة ذات المستخدم الواحد كل فاتورة محفوظة على الجهاز، وشبكة الزراير في شاشة الفاتورة
 * كانت مخفية بـ`isLocal` — يعني «دفع» و«عمل مرتجع» و«نسخ الفاتورة» مختفيين على كل فاتورة.
 * كمان «عمل مرتجع» و«نسخ الفاتورة» كانوا بيدوّروا على الفاتورة في `invoiceQuery` بس، والفاتورة
 * المحلية مش هناك — فكانوا بيفتحوا فاضي.
 */
const SCREEN = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");
const DRAFT = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

describe("زراير الفاتورة على الجهاز", () => {
  it("شبكة الأزرار مش مخفية على الفاتورة المحلية", () => {
    expect(stripComments(SCREEN)).not.toContain('${isLocal ? "hidden" : ""}');
    expect(SCREEN).toContain('<div className="mt-3 grid grid-cols-2 gap-2">');
  });

  it("«عمل مرتجع» و«نسخ الفاتورة» بيدوّروا في الطابور والقايمة كمان", () => {
    expect(DRAFT).toContain("const resolveAny = (id: string | undefined, cached: Invoice | null | undefined) =>");
    expect(DRAFT).toContain("resolveEditTarget({ id, cached, queued: queuedForEdit, list: listForEdit })");
    expect(DRAFT).toContain("const source = return_of ? (returnTarget ?? resolveAny(return_of, editTarget)) : null;");
    expect(DRAFT).toContain("const copying = copy ? (copyTarget ?? resolveAny(copy, editTarget)) : null;");
  });

  it("المرتجعات اللي لسه على الجهاز بتتحسب في «الباقي للإرجاع»", () => {
    expect(DRAFT).toContain("queuedReturnsOfSource");
    expect(DRAFT).toContain("[source, ...returnsOfSource, ...queuedReturnsOfSource]");
  });

  it("اللي بيمنع الزراير: busy أو الصلاحية بس", () => {
    expect(stripComments(SCREEN)).not.toContain("disabled={busy || isLocal}");
    expect(SCREEN).toContain("{canEditDelete && !hasReturns && (");
  });
});
