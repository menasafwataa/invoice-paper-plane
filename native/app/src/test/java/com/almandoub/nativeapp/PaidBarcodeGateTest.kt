package com.almandoub.nativeapp

import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **المسح بالكاميرا ميزة مدفوعة** (قرار مينا، ١ يناير ٢٠٢٧): الزرار بيفضل ظاهر في النسخة
 * المجانية، والمنع برسالة بتقول إنها محتاجة تفعيل — مش بإخفاء الزرار.
 */
class PaidBarcodeGateTest {

    @Test
    fun not_activated_says_the_feature_needs_activation() {
        val message = PaidFeatures.gate(PaidFeatures.Feature.BarcodeScan, paid = false)
        assertTrue("لازم ترجع رسالة منع", message != null)
        assertTrue("الرسالة بتقول إنها مدفوعة", message!!.contains("النسخة المدفوعة"))
        assertTrue("وبتقول إيه الميزة", message.contains("الباركود"))
        assertTrue("وبتقول تعمل إيه", message.contains("تفعيل"))
    }

    @Test
    fun activated_lets_the_scan_through() {
        assertNull(PaidFeatures.gate(PaidFeatures.Feature.BarcodeScan, paid = true))
    }
}
