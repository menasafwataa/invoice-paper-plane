import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const route = readFileSync("src/routes/_authenticated/route.tsx", "utf8");
const data = readFileSync("src/lib/data.ts", "utf8");

const silent = (src: string, call: string) =>
  new RegExp(`${call}[\\s\\S]{0,120}?\\.catch\\(\\(\\) => undefined\\)`).test(src);

describe("كتابة على الجهاز ما بتتبلعش في صمت", () => {
  it("adoptSavedInvoice", () => {
    expect(route).toContain('logBoundaryError(e, "adoptSavedInvoice")');
    expect(silent(route, "adoptSavedInvoice\\(")).toBe(false);
  });

  it("rememberLocalInvoice (الحفظ والتعديل)", () => {
    expect(route).toContain('logBoundaryError(e, "rememberLocalInvoice")');
    expect(route).toContain('logBoundaryError(e, "rememberLocalInvoice edit")');
    expect(silent(route, "rememberLocalInvoice\\(")).toBe(false);
  });

  it("نسخة السندات على الجهاز", () => {
    expect(route).toContain('logBoundaryError(e, "payments copy")');
  });

  it("الحركة الافتتاحية ونسخة الفاتورة", () => {
    expect(data).toContain('logBoundaryError(e, "recordOpeningStock")');
    expect(data).toContain('logBoundaryError(e, "live invoice list copy")');
    expect(silent(data, "recordOpeningStock")).toBe(false);
  });
});
