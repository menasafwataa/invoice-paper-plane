import { activeBranchId, knownBranches } from "./scope";

/**
 * **الفرع اللي الحركة بتتسجل عليه، من كل الأدلة اللي على الجهاز** (٢٨ ديسمبر ٢٠٢٦).
 *
 * `activeBranchId()` بتقرا الفرع من نطاق الجلسة، ولو النطاق ضاع (استرجاع، تبديل شركة، جلسة محلية،
 * أو السيرفر رجّع الشركة بقايمة فروع فاضية) بترجّع `null`. الحركة اللي بتتسجل بـ`null` بتختفي من
 * كل شاشة وتقرير بيفلتر بالفرع، والرصيد يختلف بين شاشة وكشف حساب — ده اللي عمل فواتير ٢٦ ديسمبر
 * وسندات ٢٠ ديسمبر (`branch_id = null`) والتقرير اللي طلع أصفار.
 *
 * الترتيب: الفرع النشط، وبعده أول فرع معروف على الجهاز للشركة، وبعده آخر فرع مكتوب على مستند في
 * نفس الطابور. **مفيش تخمين**: كل درجة بتقرا حاجة الجهاز نفسه سجّلها.
 */

/** آخر فرع مكتوب على صف في الطابور. الطابور مرتب من الأقدم للأحدث، فآخر صف فيه فرع هو الأحدث. */
export function lastBranchIn(
  rows: ReadonlyArray<{ branchId?: string | null }> | null | undefined,
): string | null {
  if (!Array.isArray(rows)) return null;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const id = rows[i]?.branchId;
    if (id) return id;
  }
  return null;
}

/** أول فرع معروف على الجهاز للشركة الحالية (الافتراضي أولًا)، أو null لو الجهاز عمره ما نزّل الفروع. */
export function branchFromCopy(): string | null {
  try {
    const list = knownBranches();
    return (list.find((b) => b.is_default) ?? list[0])?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * الفرع اللي الحركة تتكتب عليه. `active` بيتاخد من الجلسة افتراضيًا، وبيتبعت صريح في التستات عشان
 * الترتيب يتقاس من غير شبكة.
 */
export function resolveBranchId(
  rows: ReadonlyArray<{ branchId?: string | null }> | null | undefined,
  active: string | null = activeBranchId(),
): string | null {
  return active ?? branchFromCopy() ?? lastBranchIn(rows);
}
