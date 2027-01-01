package com.almandoub.nativeapp

import android.app.Activity

/**
 * **بوابة «اختيار المندوب» في الفاتورة** — نفس ترتيب [PaidGate] بالحرف، من غير مفتاح ميزة جديد.
 *
 * «اختيار المندوب» ميزة مدفوعة فعلًا (قرار مينا)، وكانت بتتحقق بـ`StoreInfo.isPaid` لوحده —
 * يعني **من غير فحص «النسخة أصلية»**، فنسخة معاد بناؤها كانت بتفضل تفتحها. ده نفس عيب ماسح
 * الباركود، وأخطر منه إن العمولة بتتحسب على الفاتورة.
 *
 * **ليه مش `PaidGate.check`**: البوابة دي بتاخد مفتاح من `PaidFeature`، والعمولة مش في مصفوفة
 * المدفوع اللي مينا حددها (١٧ ديسمبر: Excel · الأرباح · الهامش · تقادم الديون) — وإضافة مفتاح
 * جديد كانت هتقفل الميزة على كل الناس. فالترتيب هنا هو نفسه، والمفتاح هو اللي موجود.
 */
object RepGate {

    /**
     * **الحكم من غير أي رسالة** — للشاشات اللي بتعرض السبب بنفسها (زي شاشة العمولات).
     * نفس الشرطين اللي في [allowed]: النسخة أصلية + التفعيل.
     */
    fun allows(activity: Activity): Boolean =
        Integrity.allowsPaid(AppIntegrity.state(activity)) && StoreInfo.isPaid(activity)

    /** `true` = يفتح قايمة المناديب. `false` = اتعرض السبب. */
    fun allowed(activity: Activity): Boolean {
        val integrity = AppIntegrity.state(activity)
        if (!Integrity.allowsPaid(integrity)) {
            Tokens.dialog(activity)
                .setTitle("النسخة مش أصلية")
                .setMessage(
                    AppIntegrity.message(integrity) ?: "النسخة دي مش موقّعة بمفتاح المندوب — الميزات المدفوعة مقفولة.",
                )
                .setNegativeButton("تمام", null)
                .show()
            return false
        }
        if (!StoreInfo.isPaid(activity)) {
            Tokens.dialog(activity)
                .setTitle("ميزة مدفوعة")
                .setMessage("عمولة المندوب من ميزات النسخة المدفوعة — محتاج تفعيل من الإعدادات.")
                .setPositiveButton("تمام", null)
                .show()
            return false
        }
        return true
    }
}
