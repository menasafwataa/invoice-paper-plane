import { readOfflineEntry } from "./offline-cache";
import { readQueue } from "./offline-queue";
import { lastBranchIn } from "./branch-stamp";
import { rememberBranch, storedBranchId, storedCompanyId } from "./scope";
import { scopeKey } from "./rep-scope";
import type { Invoice } from "./types";

/**
 * **الفرع بيتسترجع من مستندات الجهاز** (٢٨ ديسمبر ٢٠٢٦).
 *
 * عيب `ensureScope` (الفرع بيتصفّر لما السيرفر يرجّع فروع فاضية) اتصلح، بس الإصلاح بيمنع الفقد
 * **مش بيرجّع فرعًا ضاع قبل كده**: جهاز فرعه بقى `null` والسيرفر لسه ما بيسمّيش فروع هيفضل يقول
 * «الفرع مش معروف» على كل شاشة، ومينا مش المفروض يختار بإيده عشان البرنامج يعرف فرعه.
 *
 * المصدر هو الجهاز نفسه: صفوف الطابور اللي الجهاز كتبها، ومستنداته المحفوظة. **مفيش تخمين**:
 * لو المستندات شايلة أكتر من فرع، الاختيار مش اختيار الجهاز، فبنسيبه فاضي زي ما هو.
 */

/**
 * الفرع الوحيد على مستندات صاحب الجهاز، أو `null` لو فيه أكتر من فرع (أو مفيش).
 * الصفوف اللي كتبها مندوب تاني ما بتقولش حاجة عن الفرع اللي الجهاز ده شغال فيه.
 */
export function singleBranchIn(
  rows: ReadonlyArray<{ branch_id?: string | null; created_by?: string | null }> | null | undefined,
  userId: string,
): string | null {
  if (!Array.isArray(rows) || !userId) return null;
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row) continue;
    const owner = row.created_by ?? null;
    if (owner && owner !== userId) continue;
    const branch = row.branch_id ?? null;
    if (!branch) continue;
    seen.add(branch);
    if (seen.size > 1) return null;
  }
  return seen.size === 1 ? [...seen][0]! : null;
}

/**
 * بيحاول يرجّع فرع الجهاز مرة واحدة، وبيرجّع الفرع اللي اتكتب (أو `null` لو ما لقاش دليل).
 * بيتنادى بعد ما الشركة تتحدد، وبيرجع فورًا لو الجهاز عنده فرع أصلًا.
 */
export async function recoverBranchFromDevice(userId: string): Promise<string | null> {
  if (!userId) return null;
  if (storedBranchId(userId)) return null; // الفرع معروف: مفيش حاجة نسترجعها
  /**
   * **«none» مش شركة** (٢٨ ديسمبر ٢٠٢٦، تست البوابة: `expected null · received "B"`). النطاق بيتكتب
   * بـ`company_id: "none"` لما الشركة ما تتحددش، والفحص القديم كان بيعتبره شركة فيكتب فرعًا تحت نطاق
   * مش حقيقي.
   */
  const company = storedCompanyId(userId);
  if (!company || company === "none") return null; // مفيش شركة: مفيش مكان نحط فيه فرع

  // ١) مستندات الجهاز في الطابور: مكتوبة على الجهاز ده، وآخرها هو اللي شغال فيه دلوقتي.
  const fromQueue = lastBranchIn(readQueue(userId));
  if (fromQueue && rememberBranch(userId, fromQueue)) return fromQueue;

  // ٢) قايمة الفواتير المحفوظة (نفس الأسماء اللي الشاشة بتقرا منها). أول قايمة فيها صفوف هي القايمة.
  const names = [`invoices:${scopeKey()}`, "invoices", `invoices_full:${scopeKey()}`, "invoices_full"];
  for (const name of names) {
    const rows = await readOfflineEntry<Invoice[]>(name, userId).catch(() => undefined);
    if (!Array.isArray(rows) || rows.length === 0) continue;
    const found = singleBranchIn(rows, userId);
    if (found && rememberBranch(userId, found)) return found;
    return null; // المستندات شايلة أكتر من فرع: مفيش اختيار نعمله بالنيابة عنه
  }
  return null;
}
