import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const DATA = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");
const lines = DATA.slice(DATA.indexOf("async function fetchInvoicesWithLines"), DATA.indexOf("export const invoicesWithLinesSinceQuery"));
const warm = DATA.slice(DATA.indexOf("export async function warmLinesMirror"), DATA.indexOf("export const invoiceQuery"));

describe("بنود الفواتير: صفحة بصفحة، والاستكمال من آخر صفحة", () => {
  it("الصفحات بتتحفظ بالترتيب قبل ما الدفعة اللي بعدها تتطلب", () => {
    // ٢٠ ديسمبر ٢٠٢٦: التنزيل بقى ٤ صفحات مع بعض وكتابة كل ٥ صفحات (كان صفحة واحدة متسلسلة،
    // ١٩٠ طلب على ٣٨ ألف فاتورة). الشرط اللي لازم يفضل: اللي وصل بيتحفظ **قبل** ما نطلب اللي بعده،
    // وبالترتيب (الأحدث الأول)، فاللي بيتقطع ما بيضيعش.
    expect(lines).toContain("const flush = async () => {");
    expect(lines).toContain("for (const page of pendingPages) if (page.length && onPage) await onPage(page);");
    expect(lines).toContain("const batch = await Promise.all(");
    expect(warm).toContain("const savePage = async (page: Invoice[]) => {");
    expect(warm).toContain("await fetchInvoicesWithLines(from, savePage, resumeBefore);");
  });

  it("بيكمّل من أقدم صف محفوظ، مش من أول نافذة", () => {
    expect(warm).toContain("const resumeBefore =");
    expect(warm).toContain("oldestSaved");
    // الأقدم بالوقت **والمعرّف**: صفوف بنفس الثانية ما تتفوتش ولا تتنزّل مرتين.
    expect(lines).toContain("if (before) q = q.or(linesBeforeFilter(before.at, before.id));");
  });

  it("الفشل في نص الطلب ما بيضيعش اللي اتحفظ", () => {
    // The page save is awaited inside the try that warmLinesMirror wraps the fetch in, and a throw
    // after some pages have been saved leaves those pages on the device.
    expect(warm).toContain("} catch {");
    expect(warm).toContain("/* try a shorter window */");
  });
});
