import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * النسخة الاحتياطية بتحمل ٢٦ جدول. الاسترجاع لازم يرجّعهم كلهم، والدالة اللي بترجّع الجداول الزيادة
 * لازم تكون جزء من البرنامج — مش ملف SQL بيتشغّل بإيد مرة واحدة.
 *
 * الاختبار ده بيقفل على الحاجتين: الدالة موجودة في الميجريشنز، وكل جدول في قايمة التصدير له طريق
 * استرجاع. من غير كده نسخة على داتابيز تانية بترجع ناقصة والشاشة مابتقولش إيه اللي ضاع.
 */
const root = process.cwd();
const backupSrc = readFileSync(resolve(root, "src/lib/backup.ts"), "utf8");

function listOf(name: string): string[] {
  const m = new RegExp(`const ${name} = \\[([\\s\\S]*?)\\] as const`).exec(backupSrc);
  expect(m, `قايمة ${name} مش موجودة`).toBeTruthy();
  return [...m![1]!.matchAll(/"([a-z_]+)"/g)].map((x) => x[1]!);
}

const migrations = readdirSync(resolve(root, "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort();
const restoreSql = migrations.filter((f) => /restore/i.test(f));
const allSql = restoreSql.map((f) => readFileSync(resolve(root, "supabase/migrations", f), "utf8")).join("\n");

describe("الاسترجاع بيغطي كل اللي النسخة بتحمله", () => {
  const core = listOf("TABLES");
  const extra = listOf("EXTRA_TABLES");
  const reference = listOf("REFERENCE_TABLES");

  it("قايمة التصدير فيها الجداول الزيادة (الاختبار بيقيس عليها)", () => {
    expect(core.length).toBeGreaterThan(5);
    expect(extra.length).toBeGreaterThan(15);
  });

  it("دالة restore_extra_v2 موجودة في ميجريشنز البرنامج", () => {
    const file = migrations.find((f) => /create or replace function public\.restore_extra_v2/i.test(readFileSync(resolve(root, "supabase/migrations", f), "utf8")));
    expect(file, "مفيش ميجريشن بيعرّف restore_extra_v2 — الدالة عايشة بره البرنامج").toBeTruthy();
  });

  it("كل جدول في النسخة له طريق استرجاع", () => {
    const missing: string[] = [];
    for (const table of [...core, ...extra]) {
      const insert = new RegExp(`insert into public\\.${table}\\b`, "i").test(allSql);
      const inExtra = new RegExp(`'${table}'`, "i").test(allSql);
      if (!insert && !inExtra) missing.push(table);
    }
    expect(missing).toEqual([]);
  });

  it("الجداول المرجعية (الشركة والأعضاء) مابتترجعش عن قصد", () => {
    for (const table of reference) {
      expect(new RegExp(`insert into public\\.${table}\\b`, "i").test(allSql), `${table} بتترجع في ميجريشن استرجاع`).toBe(false);
    }
  });
});
