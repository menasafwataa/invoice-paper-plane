import { describe, expect, it } from "vitest";
import { backupMismatches, judgeCheck, COUNTED_ROWS, type CheckRow } from "@/lib/delete-data";

function report(over: Partial<Record<string, string>> = {}): CheckRow[] {
  const base: Record<string, string> = {
    الحساب: "u-1",
    الشركة: "c-1",
    صلاحيتك: "owner",
    "نسخة دالة الحذف": "void",
    "أعضاء تانيين في الشركة": "0",
    "جداول ناقصة": "لا شيء — كل الجداول موجودة",
    "عدد الفواتير": "10600",
    "عدد بنود الفواتير": "67500",
    "عدد العملاء": "1200",
    "عدد الموردين": "40",
    "عدد الأصناف": "800",
    "عدد المدفوعات": "300",
    "عدد المصروفات": "90",
    "عدد عروض الأسعار": "12",
    "عدد الزيارات": "400",
  };
  const merged = { ...base, ...over };
  return Object.entries(merged)
    .filter(([, v]) => v !== undefined)
    .map(([item, value]) => ({ item, value: String(value) }));
}

function backupWith(counts: Record<string, number>, skipped: string[] = []): object {
  const file: Record<string, unknown> = { _meta: { skipped } };
  for (const row of COUNTED_ROWS) {
    const n = counts[row.table] ?? 0;
    file[row.table] = Array.from({ length: n }, (_, i) => ({ id: i }));
  }
  return file;
}

describe("judgeCheck", () => {
  it("reads the real counts off the report", () => {
    const v = judgeCheck(report());
    expect(v.blocked).toBeNull();
    expect(v.counts["invoices"]).toBe(10600);
    expect(v.counts["invoice_items"]).toBe(67500);
    expect(v.counts["customer_visits"]).toBe(400);
  });

  it("blocks when the account is not the owner", () => {
    expect(judgeCheck(report({ صلاحيتك: "rep" })).blocked).toContain("صاحب الحساب");
  });

  it("blocks while other members are still in the company", () => {
    expect(judgeCheck(report({ "أعضاء تانيين في الشركة": "2" })).blocked).toContain("2 عضو");
  });

  it("blocks when a counted table is missing on the account", () => {
    expect(judgeCheck(report({ "جداول ناقصة": "payments" })).blocked).toContain("جداول ناقصة");
  });

  it("blocks instead of counting a table that has no company link", () => {
    const v = judgeCheck(report({ "جداول من غير ربط بالشركة": "suppliers" }));
    expect(v.blocked).toContain("مفيش ربط بالشركة");
    expect(v.counts).toEqual({});
  });

  it("blocks rather than showing half a report", () => {
    const v = judgeCheck(report({ "عدد الزيارات": undefined }));
    expect(v.blocked).toContain("التقرير ناقص");
  });

  it("blocks when the report itself failed", () => {
    const v = judgeCheck([{ item: "تعذر قراءة التقرير", value: "permission denied" }]);
    expect(v.blocked).toContain("permission denied");
  });
});

describe("backupMismatches", () => {
  it("passes when every counted table made it into the file", () => {
    const { counts } = judgeCheck(report());
    expect(backupMismatches(backupWith(counts), counts)).toEqual([]);
  });

  it("catches a table with fewer rows than the screen showed", () => {
    const { counts } = judgeCheck(report());
    const file = backupWith({ ...counts, invoices: 10599 });
    expect(backupMismatches(file, counts)).toEqual(["invoices"]);
  });

  it("catches a table the backup skipped", () => {
    const { counts } = judgeCheck(report());
    expect(backupMismatches(backupWith(counts, ["payments"]), counts)).toEqual(["payments"]);
  });

  it("catches a table missing from the file altogether", () => {
    const { counts } = judgeCheck(report());
    const file = backupWith(counts) as Record<string, unknown>;
    delete file["expenses"];
    expect(backupMismatches(file, counts)).toEqual(["expenses"]);
  });
});
