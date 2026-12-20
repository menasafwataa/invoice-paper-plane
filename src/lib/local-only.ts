/**
 * **البرنامج محلي بالكامل** (٢٠ ديسمبر ٢٠٢٦، قرار مينا: «ما احنا قلنا السيلفر يتلغي» · «صلح ده دلوقتي»).
 *
 * القاعدة: الحفظ بيخلص على الجهاز. السيرفر بيتستخدم في (١) النسخة الاحتياطية و(٢) شركة فيها أكتر من
 * مندوب — الحالة الوحيدة اللي فيها كتابة بتطلع من التليفون.
 *
 * اللي بيتوقف في الشركة اللي فيها مستخدم واحد: الإرسال، إعادة المحاولات، بانر «السيرفر رفض الحركة»،
 * وعدّاد «فيه حاجات لسه ما اتبعتتش». **ومفيش حذف لأي صف موجود**: الصفوف القديمة بتفضل زي ما هي،
 * ومتطبّقة على الجهاز، وبتفضل في النسخة الاحتياطية — بس ما بتتبعتش.
 */
let localOnly = false;

export function setLocalOnly(on: boolean): void {
  localOnly = on;
}

export function isLocalOnly(): boolean {
  return localOnly;
}

/** شركة فيها مستخدم واحد (أو مفيش فريق لسه) ⇒ محلي بالكامل. أكتر من واحد ⇒ المزامنة زي ما هي. */
export function localOnlyForTeam(team: { members?: unknown[] } | null | undefined): boolean {
  const members = Array.isArray(team?.members) ? team.members.length : 0;
  return members <= 1;
}
