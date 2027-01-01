package com.almandoub.nativeapp

import android.app.Activity

/**
 * **حكم ماسح الباركود في مكان واحد** — بيمر على نفس بوابة الميزات المدفوعة اللي كل ميزة تانية
 * بتمر عليها، **بما فيها فحص «النسخة أصلية»**.
 *
 * كان قبل كده `PaidFeatures.blocked(...)` بينادى على طول من الشاشتين، فماسح الباركود كان الميزة
 * الوحيدة اللي بتتخطّى [AppIntegrity] — نسخة معاد بناؤها كانت بتتقفل فيها الأرباح وExcel والرسائل
 * ويفضل الماسح شغال. (١ يناير ٢٠٢٧.)
 *
 * ليه دالة بترجّع رسالة مش `Boolean`: الشاشتين بتعرضوا الرسالة دي بنفسهم، والاختبار بيسأل نفس
 * الدالة اللي الشاشة بتسألها — فالحكم واحد في التلاتة.
 */
object ScanGate {

    fun blocked(activity: Activity): String? {
        // **الأصلية الأول**: نفس ترتيب [PaidGate.check] بالحرف.
        val integrity = AppIntegrity.state(activity)
        if (!Integrity.allowsPaid(integrity)) {
            return AppIntegrity.message(integrity) ?: "النسخة دي مش موقّعة بمفتاح المندوب — الميزات المدفوعة مقفولة."
        }
        return PaidFeatures.blocked(PaidFeature.BARCODE_SCAN, StoreInfo.isPaid(activity), roleAllows = true)
    }
}
