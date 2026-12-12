import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * الاسترجاع هو النص اللي بيشتغل جوّه الداتابيز، ومفيش حاجة تانية في الريبو تقدر تمسكه لو اتغيّر.
 * الملف ده بيقرا الميجريشن كلام ويحاسبه على اللي وعد بيه: العمود اللي النسخة بتشيله لازم يرجع،
 * والقيمة اللي في السطر لازم تبقى في نفس مكان العمود.
 *
 * النسخة الاحتياطية بتقرا `select *` فبتشيل refund_kind و refund_cash، لكن الاسترجاع بيكتب
 * قايمة أعمدة مسمّاة — ولو العمودين مش في القايمة، كل مرتجع كاش بيرجع «مرتجع قديم» والكاش يضيع.
 */
const SQL = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261212130000_restore_keeps_refund_kind.sql"),
  "utf8",
);

/** النص اللي بين القوسين اللي بيبدأ عند `from`. */
function parenBody(text: string, from: number): string {
  let depth = 1;
  let i = from + 1;
  for (; i < text.length && depth > 0; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
  }
  return text.slice(from + 1, i - 1);
}

/** قايمة مفصولة بفواصل على المستوى الأعلى، من غير اللي جوّه الأقواس. */
function splitTop(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** قايمة الأعمدة والقيم بتاعة إدخال الفواتير في دالة الاسترجاع. */
function invoiceInsert(): { cols: string[]; vals: string[] } {
  const at = SQL.indexOf("insert into public.invoices (");
  expect(at, "مفيش إدخال فواتير في الاسترجاع").toBeGreaterThan(-1);
  const open = SQL.indexOf("(", at);
  const cols = splitTop(parenBody(SQL, open));
  const selAt = SQL.indexOf("select ", open);
  const selEnd = SQL.indexOf("from jsonb_populate_recordset", selAt);
  const vals = splitTop(SQL.slice(selAt + "select ".length, selEnd));
  return { cols, vals };
}

describe("استرجاع النسخة بيسيب نوع المرتجع زي ما هو", () => {
  it("العمودين refund_kind و refund_cash موجودين في قايمة أعمدة الفواتير", () => {
    const { cols } = invoiceInsert();
    expect(cols).toContain("refund_kind");
    expect(cols).toContain("refund_cash");
  });

  it("القيمة في نفس مكان العمود، وعدد الأعمدة زي عدد القيم", () => {
    const { cols, vals } = invoiceInsert();
    expect(vals.length).toBe(cols.length);
    expect(vals[cols.indexOf("refund_kind")]).toBe("r.refund_kind");
    expect(vals[cols.indexOf("refund_cash")]).toBe("r.refund_cash");
  });

  it("الدالة نفسها لسه هي اللي بتتعرّف، ومفيش نسخة تانية بتكتب الفواتير من غير العمودين", () => {
    expect(SQL).toContain("create or replace function public.restore_backup_v2(p_data jsonb)");
    expect(SQL.match(/insert into public\.invoices \(/g)?.length).toBe(1);
  });
});
