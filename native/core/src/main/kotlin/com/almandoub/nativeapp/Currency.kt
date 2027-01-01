package com.almandoub.nativeapp

/**
 * **رمز العملة** — واحد للبرنامج كله، وبييجي من جدول `settings` في القاعدة (مفتاح
 * [KEY])، والافتراضي «ج.م».
 *
 * `Paper.money` هي **الدالة الوحيدة** اللي بتضيف الرمز، وكل الشاشات والتقارير والمطبوعات
 * والمشاركة بتقرا منها — فمستحيل رقم مالي يطلع من غير رمز، ومستحيل رمزين مختلفين في شاشتين.
 */
object Currency {

    const val DEFAULT = "ج.م"

    /** مفتاح الرمز في جدول `settings`. */
    const val KEY = "currency_symbol"

    @Volatile
    var symbol: String = DEFAULT
        private set

    /** رمز فاضي أو مسافات = الافتراضي: مفيش رقم مالي من غير رمز. */
    fun set(value: String?) {
        symbol = (value ?: "").trim().ifEmpty { DEFAULT }
    }

    /** اللي بيتحط بعد الرقم: مسافة غير قابلة للكسر (الرقم والرمز ما يتفصلوش على سطرين) + الرمز. */
    fun suffix(): String = "\u00A0" + symbol
}
