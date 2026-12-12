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

/**
 * عقد الدالة مع الشاشة: خانات الرجوع. القاعدة كانت أحدث من الريبو مرة، ونسخة الريبو كانت بترجع
 * ٥ خانات وتضيّع errors و error_reasons و details — يعني «تم» بلا تفاصيل ولا أخطاء. الاختبار ده
 * بيثبّت العقد كامل، فأي نسخة جاية تنقص خانة تفشل هنا قبل ما توصل القاعدة.
 */
const V2_SQL = readFileSync(resolve(root, "supabase/migrations/20261212140000_restore_extra_v2.sql"), "utf8");

describe("restore_extra_v2 بترجع نفس الخانات اللي الشاشة بتقراها", () => {
  const KEYS = ["applied", "errors", "error_reasons", "details", "already_there", "lost", "reasons", "applied_total"];

  it("الثمانية كلهم في الرجوع", () => {
    const at = V2_SQL.lastIndexOf("return jsonb_build_object(");
    expect(at).toBeGreaterThan(-1);
    const block = V2_SQL.slice(at, V2_SQL.indexOf(");", at));
    for (const key of KEYS) expect(block, `خانة ${key} ناقصة`).toContain(`'${key}',`);
  });

  it("كل حالة فشل بتتسجل في details و errors و error_reasons، مش في lost لوحده", () => {
    const count = (pat: RegExp) => (V2_SQL.match(pat) ?? []).length;
    const lost = count(/lost := lost \|\|/g);
    const details = count(/details := details \|\|/g);
    const errors = count(/errors := errors \|\|/g);
    const errorReasons = count(/error_reasons := error_reasons \|\|/g);
    expect(details).toBeGreaterThanOrEqual(lost);
    expect(errors).toBe(errorReasons);
    expect(errors).toBeGreaterThan(0);
  });

  it("الفروع وإعدادات المحل بيترجعوا فيها", () => {
    expect(V2_SQL).toContain("insert into public.branches");
    expect(V2_SQL).toContain("insert into public.company_settings");
  });
});

/**
 * الفاصلة المنقوطة بعد $function$ مش تفصيلة: من غيرها الملف كله ملفش (syntax error at or near
 * "revoke")، والـSQL agent اضطر يضيفها بإيده على القاعدة. الحاجة اللي اتشغّلت مش اللي في الريبو.
 */
describe("الملف ينفع يتنفّذ زي ما هو", () => {
  it("قفل جسم الدالة بفاصلة منقوطة", () => {
    expect(V2_SQL).toContain("$function$;");
  });

  it("جسم الدالة اتفتح مرة واتقفل مرة، والقفل بفاصلة", () => {
    expect(V2_SQL.match(/\$function\$/g)?.length).toBe(2);
    expect(V2_SQL.match(/^\$function\$;\s*$/gm)?.length).toBe(1);
    // الجملتين اللي بعد الدالة مقفولين كمان
    expect(V2_SQL).toMatch(/^revoke all on function .*;$/m);
    expect(V2_SQL).toMatch(/^grant execute on function .*;$/m);
  });
});
