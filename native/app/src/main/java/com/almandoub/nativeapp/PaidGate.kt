package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent

/**
 * **بوابة الميزات المدفوعة في الشاشات**: بتسأل [PaidFeatures] (المصدر الوحيد للقرار) وبتعرض
 * السبب لو ممنوع. الشاشة بتناديها قبل ما تفتح أو تنفّذ، وما بتنفّذش حاجة لو رجعت `false`.
 */
object PaidGate {

    /** `true` = مكمّل. `false` = اتعرض السبب والتنفيذ بيقف هنا. */
    fun check(activity: Activity, feature: PaidFeature): Boolean {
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
        builder.show()
        return false
    }

    /**
     * **تصريح للدوال المدفوعة في `core`**: بيعرض السبب ويرجّع `null` لو مش مسموح، أو التصريح
     * اللي الدالة المدفوعة بتقبله. مفيش طريقة تانية تعمل `PaidEntitlement`.
     */
    fun grant(activity: Activity, feature: PaidFeature): PaidEntitlement? {
        if (!check(activity, feature)) return null
        return PaidEntitlement.grant(feature, LicenseStore.status(activity))
    }
}
