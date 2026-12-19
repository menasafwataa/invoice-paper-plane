import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

/**
 * `sync_live_functions` بياخد الداتابيز الحية، فأي دالة في الحية أقدم من الريبو بترجع لورا **بصمت**.
 * حصل مع `delete_invoice` (فقد حارسين) ومع `member_cash`. الحارس ده بيمسك الترجوع.
 */
const DIR = "supabase/migrations";
const ORDER = readFileSync("migrations.order", "utf8");

function lastDefinition(fn: string): { file: string; body: string } {
  const files = readdirSync(DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort((a, b) => ORDER.indexOf(`${DIR}/${a}`) - ORDER.indexOf(`${DIR}/${b}`));
  let found = { file: "", body: "" };
  for (const f of files) {
    const src = readFileSync(`${DIR}/${f}`, "utf8");
    const re = new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\([\\s\\S]*?\\$\\$;`, "g");
    for (const m of src.matchAll(re)) found = { file: f, body: m[0] };
  }
  return found;
}

describe("تعريفات الدوال الحية", () => {
  it("آخر تعريف لـdelete_invoice فيه حارس المرتجعات وحارس الحذف المرفوض", () => {
    const { file, body } = lastDefinition("delete_invoice");
    // **مش بنثبّت اسم الملف** (١٩ ديسمبر ٢٠٢٦): كل إصلاح بيعيد تعريف الدالة في ملف جديد، والاسم
    // اللي كان متثبت هنا (`20261219280000`) خلّى الحارس يفشل لما `20261219330000` أعاد التعريف —
    // مع إن الجسم سليم. اللي بيتحرس هو **الجسم**: الحارسين + استرجاع التكلفة + عكس المخزون.
    expect(ORDER).toContain(`supabase/migrations/${file}`);
    expect(body).toMatch(/has returns/);
    expect(body).toMatch(/delete refused/);
    expect(body).toMatch(/GET DIAGNOSTICS/);
    // سطر استرجاع التكلفة اللي ضاع مرة في `20261219310100` ورجع في `20261219330000`.
    expect(body).toMatch(/cost_price\s*=/);
    expect(body).toMatch(/_reverse_invoice_stock/);
  });
});
