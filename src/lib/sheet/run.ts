import { supabase } from "@/integrations/supabase/client";
import type { SheetValues } from "./plan";
import type { SheetKind } from "./table";

/** نتيجة الاستيراد الحقيقية من القاعدة (مش التوقع اللي في الشاشة). */
export interface ImportOutcome {
  created: number;
  updated: number;
  rows: number;
  /** حقول اتسابت لأن صاحب الحساب مندوب: الرصيد الافتتاحي وحد الائتمان للمالك والمدير بس. */
  dropped: string[];
}

type Rpc = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message?: string; code?: string } | null }>;

const MISSING_FUNCTION =
  "الاستيراد محتاج ملف SQL اسمه import_master_data يتشغّل مرة واحدة على قاعدة البيانات. اطلبه من الدعم الفني وشغّله في محرر SQL، وبعدها الاستيراد هيشتغل على طول.";

/**
 * تنفيذ الخطة في القاعدة: كل الصفوف في نداء واحد، والقاعدة بتسجلهم في عملية واحدة —
 * يا كلهم يا ولا صف. أي صف فيه مشكلة بيرجع برقمه وسببه، ومفيش حاجة بتتسجل.
 */
export async function runSheetImport(
  kind: SheetKind,
  rows: Array<{ row: number; values: SheetValues }>,
): Promise<ImportOutcome> {
  if (rows.length === 0) return { created: 0, updated: 0, rows: 0, dropped: [] };
  // لازم ننده عليها كـ method بتاعة العميل: نسخة مفصولة من rpc بتفقد this وبترجع
  // "Cannot read properties of undefined (reading 'rest')" من غير ما توصل للسيرفر أصلاً.
  const rpc = supabase.rpc.bind(supabase) as unknown as Rpc;
  const { data, error } = await rpc("import_master_data", { p_kind: kind, p_rows: rows });
  if (error) {
    const message = String(error.message ?? "");
    if (error.code === "PGRST202" || /could not find the function|schema cache/i.test(message)) {
      throw new Error(MISSING_FUNCTION);
    }
    throw new Error(message || "تعذر الاستيراد");
  }
  const out = data as { created?: number; updated?: number; rows?: number; dropped?: string[] } | null;
  if (!out || typeof out !== "object") throw new Error("السيرفر ما رجّعش نتيجة الاستيراد — مفيش حاجة اتسجلت");
  return {
    created: Number(out?.created ?? 0),
    updated: Number(out?.updated ?? 0),
    rows: Number(out?.rows ?? 0),
    dropped: Array.isArray(out?.dropped) ? out.dropped : [],
  };
}

/** هل دالة الاستيراد موجودة على القاعدة؟ الشاشة بتسأل قبل ما تسمح بالضغط. */
export async function importFunctionReady(): Promise<boolean> {
  const rpc = supabase.rpc.bind(supabase) as unknown as Rpc;
  const { error } = await rpc("import_master_data", { p_kind: "customers", p_rows: [] });
  if (!error) return true;
  const message = String(error.message ?? "");
  if (error.code === "PGRST202" || /could not find the function|schema cache/i.test(message)) return false;
  // الدالة موجودة بس رفضت الصفوف الفاضية — ده معناه إنها متسجلة.
  return true;
}
