package com.almandoub.nativeapp

/**
 * **حالة الجهاز بالنسبة لعضويته في الشركة** (٢ يناير ٢٠٢٧).
 *
 * الجهاز المربوط بعضو (بكود الدخول) ليه أربع حالات، والقرار في مكان واحد عشان الشاشات كلها
 * تسأل نفس السؤال:
 * - [NOT_LINKED]: جهاز جديد أو جهاز المالك — البرنامج عادي.
 * - [ACTIVE]: عضو موجود ومش مقفول — البرنامج عادي بصلاحيات وظيفته.
 * - [REMOVED]: العضو اتشال من `members` — **البرنامج كله بيتقفل** (مش ينزل مندوب).
 * - [LOCKED]: العضو موجود بس مقفول (`locked = 1`) — نفس القفل، والفرق في الرسالة.
 *
 * **القفل على الواجهة بس**: مفيش حذف صفوف ولا مسح قاعدة — بيانات العضو فلوس ناس، ولو المالك
 * رجّعه ترجع الأمور زي ما كانت.
 */
enum class MemberState {
    NOT_LINKED,
    ACTIVE,
    REMOVED,
    LOCKED,
    ;

    /** البرنامج يتقفل؟ (متشال أو مقفول) */
    val closesTheApp: Boolean get() = this == REMOVED || this == LOCKED
}

/**
 * القرار النقي: [linkedId] معرّف العضو المربوط على الجهاز (أو `null`)، [exists] العضو موجود في
 * `members`، [locked] العضو مقفول.
 */
fun memberStateOf(linkedId: String?, exists: Boolean, locked: Boolean): MemberState = when {
    linkedId.isNullOrBlank() -> MemberState.NOT_LINKED
    !exists -> MemberState.REMOVED
    locked -> MemberState.LOCKED
    else -> MemberState.ACTIVE
}
