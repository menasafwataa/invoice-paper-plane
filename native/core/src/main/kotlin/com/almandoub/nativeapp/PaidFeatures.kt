package com.almandoub.nativeapp

/**
 * **الميزات المدفوعة في مكان واحد**.
 *
 * البوابة قاعدة واحدة: **ميزة مدفوعة + صلاحية دور**. الزرار بيبان دايمًا (ما بيتخبّاش)، واللي
 * مش مسموح له بيدوس فيطلع له سبب واضح: «النسخة المدفوعة» ولا «مقفولة لدورك». الاختفاء بيخلّي
 * المستخدم يفتكر إن الميزة مش موجودة أصلًا.
 *
 * الشاشات بتنادي [blocked] قبل ما تفتح الميزة أو تنفّذها — والميزة نفسها (زي كتابة ملف Excel)
 * ما بتقررش هل المستخدم دافع؛ القرار هنا وفي الشاشة بس.
 */
enum class PaidFeature(
    val key: String,
    /** الاسم اللي بيتقال للمستخدم. */
    val label: String,
    /** الصلاحية اللي الدور لازم يكون معاه (فاضية = مفيش شرط دور، الدفع بس). */
    val permission: String,
    /** `false` = ميزة مالهاش صلاحية دور — القرار فيها على الدفع لوحده. */
    val needsRole: Boolean = true,
) {
    /** تصدير Excel — مدفوع (زي القديم: Excel مدفوع، والطباعة وPDF مجانية). */
    EXCEL("excel", "تصدير Excel", "reports"),

    /** تقرير الأرباح وصافي الربح — مدفوع + صلاحية «الأرباح» (قرار مينا: «اقفلها»). */
    PROFIT("profit", "تقارير الأرباح", "profits"),

    /**
     * قراءة الباركود بالكاميرا — **مدفوعة بس** (قرار مينا، ٤ يناير ٢٠٢٧): الزرار بيفضل ظاهر،
     * والضغط بيقول «محتاجة تفعيل». مالهاش صلاحية دور، عشان التحديث ما يفتحهاش مجانًا.
     */
    BARCODE_SCAN("barcode_scan", "قراءة الباركود بالكاميرا", "", needsRole = false),

    /** رسائل واتساب المجدولة (تذكيرات الاستحقاق) — مدفوعة. */
    REMINDERS("reminders", "رسائل واتساب المجدولة", "collections"),

    /** أعمار الديون (٣٠ · ٦٠ · ٩٠ · أكتر) — مدفوعة بقرار مينا (١٧ ديسمبر: «أعمار الديون مدفوعة»). */
    AGING("aging", "أعمار الديون", "reports"),

    /**
     * **الفريق والصلاحيات** — مدفوعة (قرار مينا، ١ يناير ٢٠٢٧).
     *
     * في البرنامج القديم كانت مقفولة بـ`featureUnlocked("multiUser")` و`LockedFeature`، وفي
     * النسخة الجديدة كانت **مفتوحة بالكامل** (`TeamActivity` مالهاش أي بوابة) — يعني أهم ميزة
     * في النسخة المدفوعة كانت بتتوزّع ببلاش.
     *
     * مالهاش صلاحية دور: القرار فيها على الدفع لوحده، والقواعد جوه الشاشة (`Roles.kt`) هي اللي
     * بتحدد مين يغيّر إيه. كده الدور ما بيبقاش شرط مضاعف على ميزة مدفوعة.
     */
    TEAM("team", "الفريق والصلاحيات", "", needsRole = false),
}

/**
 * **تصريح مدفوع** — النوع الوحيد اللي الدوال المدفوعة بتقبله.
 *
 * **ما بيتعملش بـ`new` من أي مكان**: الكونسول `private`، والمصنع الوحيد [grant] بيقبل
 * [Entitlement.Paid] بس — واللي في التطبيق ما بيطلعش غير من [Entitlements.evaluate] على ترخيص
 * موقّع ومتحقق. يعني نسيان البوابة في شاشة = استثناء وقت التشغيل، مش ميزة ببلاش.
 */
class PaidEntitlement private constructor(
    val feature: PaidFeature,
    val expires: String,
) {
    /** التصريح ده يخص الميزة دي؟ (تصريح Excel ما يفتحش الأرباح) */
    fun covers(feature: PaidFeature): Boolean = feature == this.feature

    companion object {
        /** البوابة: بترجّع تصريح لو الترخيص مدفوع فعلاً، أو `null`. */
        fun grant(feature: PaidFeature, entitlement: Entitlement?): PaidEntitlement? = when (entitlement) {
            is Entitlement.Paid -> PaidEntitlement(feature, entitlement.expires)
            else -> null
        }
    }
}

object PaidFeatures {

    /**
     * سبب المنع، أو `null` لو مسموح.
     *
     * الترتيب مقصود: الصلاحية الأول (الدور ما يشوفش حاجة مش من حقه أصلًا)، وبعدين الدفع.
     */
    fun blocked(feature: PaidFeature, paid: Boolean, roleAllows: Boolean): String? = when {
        !roleAllows -> "الميزة دي مقفولة لدورك — صاحب الحساب اللي يفتحها من الفريق والصلاحيات."
        !paid -> "«" + feature.label + "» في النسخة المدفوعة — فعّل النسخة من الإعدادات وبعدها تشتغل."
        else -> null
    }

    /** رسالة زر الإجراء اللي بيتفتح جنب سبب المنع (الإعدادات للدفع، ولا حاجة للصلاحية). */
    fun fixLabel(feature: PaidFeature, paid: Boolean, roleAllows: Boolean): String? = when {
        !roleAllows -> null
        !paid -> "الإعدادات"
        else -> null
    }


}
