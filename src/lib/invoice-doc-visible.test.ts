import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **الفاتورة المحفوظة تظهر في القايمة من غير أي flush** (٢٧ ديسمبر ٢٠٢٦، الوالد).
 *
 * `readAll("invoices")` = `invoicesForScreen` اللي بيدمج المستندات `invoice:<id>` (والمستند بيكسب).
 * فالمستند لازم يكون في الفهرس **قبل** ما `rememberLocalInvoice` ترجع — وإلا فيه نافذة بيختفي فيها
 * المستند من القايمة والتقرير والمخزون.
 */
const body = () => stripComments(readFileSync(resolve(process.cwd(), "src/lib/invoice-cache.ts"), "utf8"));

describe("المستند ظاهر قبل الرجوع", () => {
  it("الفهرس بيتكتب بـawait مش void", () => {
    const src = body();
    expect(src).toContain("await indexRememberInvoice(userId, row)");
    expect(src).not.toContain("void indexRememberInvoice(userId, row)");
  });

  it("القوايم الثقيلة تفضل مؤجّلة (الحفظ ما يستناش ٧٤ ميجا)", () => {
    expect(body()).toContain("scheduleListFlush()");
  });

  it("قراءة القايمة بتدمج المستندات على طول", () => {
    const data = stripComments(readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8"));
    expect(data).toContain("readInvoiceDocuments<Invoice>(uid)");
    expect(data).toContain("unionByFreshness(stamps)");
  });
});
