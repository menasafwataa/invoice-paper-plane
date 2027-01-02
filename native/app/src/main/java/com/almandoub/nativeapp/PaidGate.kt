package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent

/**
 * **بوابة الميزات المدفوعة في الشاشات**: بتسأل [PaidFeatures] (المصدر الوحيد للقرار) وبتعرض
 * السبب لو ممنوع. الشاشة بتناديها قبل ما تفتح أو تنفّذ، وما بتنفّذش حاجة لو رجعت `false`.
 */
object PaidGate {

    /** `true` = مكمّل. `false` = اتعرض السبب والتنفيذ بيقف هنا. */
    fun check(activity: Activity, feature: PaidFeature, onDenied: (() -> Unit)? = null): Boolean {
        // **النسخة الأصلية الأول**: نسخة معاد بناؤها ما بتفتحش ميزة مدفوعة حتى لو الترخيص سليم.
        val integrity = AppIntegrity.state(activity)
        if (!Integrity.allowsPaid(integrity)) {
            Tokens.dialog(activity)
                .setTitle("النسخة مش أصلية")
                .setMessage(AppIntegrity.message(integrity) ?: "النسخة دي مش موقّعة بمفتاح المندوب.")
                .setNegativeButton("تمام", null)
                .setOnDismissListener { onDenied?.invoke() }
                .show()
            return false
        }
        val paid = StoreInfo.isPaid(activity)
        val roleAllows = !feature.needsRole || StoreInfo.can(activity, feature.permission)
        val reason = PaidFeatures.blocked(feature, paid, roleAllows) ?: return true
        val builder = Tokens.dialog(activity)
            .setTitle(if (!roleAllows) "مقفولة لدورك" else "ميزة مدفوعة")
            .setMessage(reason)
            .setNegativeButton("تمام", null)
        val fix = PaidFeatures.fixLabel(feature, paid, roleAllows)
        if (fix != null) {
            builder.setPositiveButton(fix) { _, _ ->
                activity.startActivity(Intent(activity, SettingsActivity::class.java))
            }
        }
        // **ممنوع القفل الساكت** (٢ يناير ٢٠٢٧): الشاشات اللي بتقفل نفسها بعد الرفض كانت بتقفل
        // النافذة معاها، فالمستخدم يدوس ومالوش أي تفسير. `onDenied` بيتنادى بعد ما يقفل الرسالة.
        builder.setOnDismissListener { onDenied?.invoke() }
        builder.show()
        return false
    }

    /**
     * **تصريح للدوال المدفوعة في `core`**: بيعرض السبب ويرجّع `null` لو مش مسموح، أو التصريح
     * اللي الدالة المدفوعة بتقبله. مفيش طريقة تانية تعمل `PaidEntitlement`.
     */
    fun grant(activity: Activity, feature: PaidFeature): PaidEntitlement? =
        grant(activity, feature, null)

    /**
     * نفس [grant] لكن **بتقول للشاشة تعمل إيه بعد ما المستخدم يقرا السبب**.
     *
     * العيب اللي ده بيقفله (٢ يناير ٢٠٢٧): «تقرير المبيعات والأرباح» كان بيقفل نفسه فورًا لما
     * البوابة ترفض، فالنافذة اللي فيها السبب بتتقفل معاه والمستخدم يشوف «مفيش حاجة خالص».
     * دلوقتي الشاشة بتقفل **بعد** ما الرسالة تتقفل ([onDenied])، زي باقي الشاشات.
     */
    fun grant(
        activity: Activity,
        feature: PaidFeature,
        onDenied: (() -> Unit)?,
    ): PaidEntitlement? {
        if (!check(activity, feature, onDenied)) return null
        return PaidEntitlement.grant(feature, LicenseStore.status(activity))
    }
}
