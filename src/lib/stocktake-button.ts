/**
 * **الزرار بيقول الخطوة اللي هيحصل عليها** (٢٧ ديسمبر ٢٠٢٧): «اعتماد الجرد» كان اسمه واحد في
 * الحالتين، فالمستخدم ما كانش يفرّق بين «لسه بيعرض» و«ده اللي هيثبّت». النص هنا بيتبع الحالة:
 * - مش في جرد ⇒ «بدء جرد المخزون».
 * - في جرد ⇒ «تأكيد الجرد نهائي»، وسطر التحذير بيظهر **مع الحالة دي بس**.
 */
export function stocktakeButtonLabel(inStocktake: boolean): string {
  return inStocktake ? "تأكيد الجرد نهائي" : "بدء جرد المخزون";
}

/** سطر «الفرق هيتسجل حركة مخزون» بيظهر بس في حالة التثبيت. */
export function stocktakeCommitNoteVisible(inStocktake: boolean): boolean {
  return inStocktake === true;
}
