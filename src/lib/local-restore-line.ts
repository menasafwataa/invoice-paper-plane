import type { LocalRestoreResult } from "./restore-local";

/**
 * حكم الاسترجاع المحلي في كلمة واحدة — اللي الشاشة بتقوله في التلخيص.
 *
 * **`complete` مش `verified`** (٢٠ ديسمبر ٢٠٢٦): `complete` معناه «الملف شايل كل الجداول اللي ليها
 * مكان على الجهاز». ده مش معناه إن اللي اتكتب هو اللي في الملف. الشاشة كانت بتطلع تلخيص نجاح أخضر
 * بـ`complete` وتحته في نفس اللحظة بلوك أحمر «مش مطابق — دي الفروق» — رسالتين متضادتين في شاشة
 * واحدة، وواحدة منهم بتطمن على غير حق.
 */
export type LocalRestoreLine = "verified" | "missing" | "not-landed" | "differs";

export function localRestoreLine(result: LocalRestoreResult): LocalRestoreLine {
  if (result.verified) return "verified";
  /**
   * **«الملف مش شايل» ≠ «الملف شايله وما نزلش»** (٢٧ ديسمبر ٢٠٢٦): الاتنين كانوا `missing`، والشاشة
   * تقول «الملف مش شايل:» بقايمة فاضية لما يكون العيب في الكتابة. الفرق ده هو اللي بيقول لمينا
   * يجرّب تاني بدل ما يدوّر على نسخة تانية.
   */
  if ((result.notLanded?.length ?? 0) > 0 || (result.failed?.length ?? 0) > 0) return "not-landed";
  if (!result.complete) return "missing";
  return "differs";
}
