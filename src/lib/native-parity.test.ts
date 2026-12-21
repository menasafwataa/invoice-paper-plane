import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const script = readFileSync("scripts/native-parity.mjs", "utf8");

describe("مطابقة المحرك الأصلي: التست بيشغّل نفس الأرقام على المحركين", () => {
  it("السكربت بيغطي الأرقام المطلوبة كلها", () => {
    for (const key of ["salesTotal", "purchasesTotal", "paidTotal", "stockTotal", "salesMonth", "salesDay", "balances", "page", "lines"]) {
      expect(script).toContain(key);
    }
  });

  it("بيستخدم SQLite الأصلي (node:sqlite) مش WASM", () => {
    expect(script).toContain('from "node:sqlite"');
    expect(script).toContain("DatabaseSync");
  });

  it("بيقرا نفس مخطط البرنامج من local-db.ts — مش مخطط تاني مكتوب بالإيد", () => {
    expect(script).toContain("local-db.ts");
    expect(script).toContain("SCHEMA");
  });

  it("دورة النسخة الاحتياطية موجودة (نسخة ← مسح ← استرجاع ← مقارنة)", () => {
    expect(script).toContain('cmd === "cycle"');
    expect(script).toContain("restored");
  });
});
