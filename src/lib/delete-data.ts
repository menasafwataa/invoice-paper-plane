import { supabase } from "@/integrations/supabase/client";
import { backupFile, readBackupFile, saveLocalBackup, type BackupCopy } from "@/lib/backup";

/**
 * الحذف النهائي: الأرقام اللي بتتعرض قبل الحذف، والنسخة الاحتياطية اللي لازم تتم الأول.
 *
 * الشاشة مابتخمّنش أرقام: كل رقم جاي من public.delete_my_data_check() — قراءة فقط،
 * بصلاحية صاحب الحساب، وبيعدّ اللي بيتمسح فعلاً. وبعد النسخة بنقارن عدد الصفوف اللي
 * دخلت الملف بالعدد اللي الشاشة عرضته؛ لو اختلفوا، مافيش حذف.
 */

export interface CheckRow {
  item: string;
  value: string;
}

/** السطور اللي الشاشة بتعرضها، بترتيبها، والجدول اللي كل سطر بيعدّه في النسخة. */
export const COUNTED_ROWS = [
  { label: "عدد الفواتير", table: "invoices" },
  { label: "عدد بنود الفواتير", table: "invoice_items" },
  { label: "عدد العملاء", table: "customers" },
  { label: "عدد الموردين", table: "suppliers" },
  { label: "عدد الأصناف", table: "products" },
  { label: "عدد المدفوعات", table: "payments" },
  { label: "عدد المصروفات", table: "expenses" },
  { label: "عدد عروض الأسعار", table: "quotations" },
  { label: "عدد الزيارات", table: "customer_visits" },
] as const;

export type CountMap = Record<string, number>;

export interface CheckVerdict {
  /** عدد الصفوف في كل جدول، زي ما الشاشة عرضته. */
  counts: CountMap;
  /** سبب يمنع الحذف من أصله، أو null لو الحذف ممكن. */
  blocked: string | null;
}

export class DeleteBackupError extends Error {
  constructor(
    readonly tables: string[],
    message: string,
  ) {
    super(message);
    this.name = "DeleteBackupError";
  }
}

/** تقرير القراءة من الدالة. */
export async function readDeleteCheck(): Promise<CheckRow[]> {
  const { data, error } = await supabase.rpc("delete_my_data_check" as never);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as CheckRow[];
  return rows.filter((r) => r && typeof r.item === "string");
}

function numberOrNull(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const n = Number(String(raw).trim());
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * يقرأ التقرير ويقول: الأرقام كام، وهل ينفع الحذف أصلاً.
 * صاحب الحساب بس، ومفيش أعضاء تانيين، وكل الأرقام موجودة — أي واحدة ناقصة بتمنع الحذف،
 * لأن شاشة بتعدّ نص الحاجة أسوأ من شاشة بتقول مش قادرة تعدّ.
 */
export function judgeCheck(rows: CheckRow[]): CheckVerdict {
  const byLabel = new Map(rows.map((r) => [r.item.trim(), r.value]));
  const counts: CountMap = {};

  const failed = byLabel.get("تعذر قراءة التقرير");
  if (failed !== undefined) return { counts, blocked: `تعذر قراءة التقرير: ${failed}` };

  const role = byLabel.get("صلاحيتك");
  if (!role) return { counts, blocked: "مش قادر أقرأ صلاحيتك على الشركة" };
  if (role.trim() !== "owner") return { counts, blocked: "الحذف لصاحب الحساب بس" };

  const others = numberOrNull(byLabel.get("أعضاء تانيين في الشركة"));
  if (others === null) return { counts, blocked: "مش قادر أعدّ أعضاء الشركة" };
  if (others > 0)
    return { counts, blocked: `فيه ${others} عضو تاني في الشركة — لازم يتشيلوا الأول` };

  const missing = byLabel.get("جداول ناقصة");
  if (missing !== undefined && !missing.trim().startsWith("لا شيء")) {
    return { counts, blocked: `جداول ناقصة على الحساب: ${missing}` };
  }

  // جدول مالوش company_id: الدالة بتقوله بالاسم بدل ما تعدّ الجدول كله.
  // العدّ الواسع هنا كان هيحسب شركة تانية على شاشة بيقرر فيها يمسح.
  const noCompany = byLabel.get("جداول من غير ربط بالشركة");
  if (noCompany !== undefined) {
    return { counts, blocked: `مش قادر أعدّ ${noCompany} — مفيش ربط بالشركة` };
  }

  for (const row of COUNTED_ROWS) {
    const n = numberOrNull(byLabel.get(row.label));
    if (n === null) return { counts, blocked: "مش قادر أعدّ كل حاجة — التقرير ناقص" };
    counts[row.table] = n;
  }

  return { counts, blocked: null };
}

/**
 * الجداول اللي عدد صفوفها في ملف النسخة مش زي العدد اللي الشاشة عرضته.
 * ملف ناقص جدول أو ناقص صفوف مش نسخة احتياطية، ومابنمسحش على أساسه.
 */
export function backupMismatches(backup: object, counts: CountMap): string[] {
  const file = backup as Record<string, unknown>;
  const meta = file["_meta"] as { skipped?: string[] } | undefined;
  const skipped = new Set<string>(meta?.skipped ?? []);
  const bad: string[] = [];
  for (const row of COUNTED_ROWS) {
    const expected = counts[row.table];
    if (expected === undefined) continue;
    if (skipped.has(row.table)) {
      bad.push(row.table);
      continue;
    }
    const rows = file[row.table];
    if (!Array.isArray(rows) || rows.length !== expected) bad.push(row.table);
  }
  return bad;
}

/**
 * نسخة احتياطية كاملة، مقروءة تاني من الملف نفسه، ومحفوظة على الموبايل —
 * وبعدها بس يبدأ الحذف. أي فشل هنا معناه مافيش حذف.
 */
export async function backupBeforeDelete(counts: CountMap): Promise<BackupCopy> {
  const { file, skipped } = await backupFile();
  const parsed = await readBackupFile(file);
  const bad = backupMismatches(parsed, counts);
  if (bad.length > 0) {
    const detail =
      skipped.length > 0 ? `${bad.join(", ")} (skipped: ${skipped.join(", ")})` : bad.join(", ");
    throw new DeleteBackupError(bad, `backup does not match the screen: ${detail}`);
  }
  return saveLocalBackup(file);
}
