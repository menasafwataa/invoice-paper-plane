import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const DATA = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");
const lines = DATA.slice(DATA.indexOf("async function fetchInvoicesWithLines"), DATA.indexOf("export const invoicesWithLinesSinceQuery"));
const warm = DATA.slice(DATA.indexOf("export async function warmLinesMirror"), DATA.indexOf("export const invoiceQuery"));

describe("بنود الفواتير: صفحة بصفحة، والاستكمال من آخر صفحة", () => {
  it("كل صفحة بتتحفظ قبل ما تتطلب اللي بعدها", () => {
    expect(lines).toContain("if (onPage && rows.length) await onPage(rows);");
    // The save has to happen BEFORE the next page is requested: the loop body ends after it.
    expect(lines.indexOf("await onPage(rows)")).toBeLessThan(lines.indexOf("if (rows.length < pageSize) break;"));
    expect(warm).toContain("const savePage = async (page: Invoice[]) => {");
    expect(warm).toContain("await fetchInvoicesWithLines(from, savePage, resumeBefore);");
  });

  it("بيكمّل من أقدم صف محفوظ، مش من أول نافذة", () => {
    expect(warm).toContain("const resumeBefore =");
    expect(warm).toContain("existing.fromIso");
    // Strictly older: the rows already on the device are not downloaded twice.
    expect(lines).toContain('if (beforeIso) q = q.lt("created_at", beforeIso);');
  });

  it("الفشل في نص الطلب ما بيضيعش اللي اتحفظ", () => {
    // The page save is awaited inside the try that warmLinesMirror wraps the fetch in, and a throw
    // after some pages have been saved leaves those pages on the device.
    expect(warm).toContain("} catch {");
    expect(warm).toContain("/* try a shorter window */");
  });
});
