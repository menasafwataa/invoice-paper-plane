package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **السكرين شوت شغال افتراضيًا** — قرار مينا (١ يناير ٢٠٢٧): بياخد صورة الفاتورة ويبعتها واتساب،
 * فقفل التصوير بقى **اختيار** في الإعدادات، والمستخدم هو اللي بيشغّله بنفسه.
 *
 * الاختبار بيثبت حاجتين: المفتاح ما بيتفتحش غير بالقيمة اللي البرنامج نفسه بيكتبها، وأي حالة
 * غريبة (مفيش إعداد، فاضي، نص بايظ) بترجع للافتراضي **مفتوح** — مش تقفل التصوير بالغلط.
 */
class ScreenPolicyTest {

    @Test
    fun screenshots_work_by_default_when_nothing_is_saved() {
        assertFalse(ScreenPolicy.DEFAULT_ENABLED)
        assertFalse(ScreenPolicy.isEnabled(null))
        assertFalse(ScreenPolicy.isEnabled(""))
        assertFalse(ScreenPolicy.isEnabled("   "))
        assertFalse(ScreenPolicy.isEnabled(ScreenPolicy.OFF))
        assertEquals("0", ScreenPolicy.stored(false))
    }

    @Test
    fun the_switch_only_opens_with_the_value_the_app_writes() {
        assertTrue(ScreenPolicy.isEnabled(ScreenPolicy.ON))
        assertTrue(ScreenPolicy.isEnabled(" 1 "))
        assertEquals("1", ScreenPolicy.stored(true))
    }

    @Test
    fun any_unknown_value_falls_back_to_screenshots_working() {
        assertFalse(ScreenPolicy.isEnabled("yes"))
        assertFalse(ScreenPolicy.isEnabled("2"))
        assertFalse(ScreenPolicy.isEnabled("false"))
        assertFalse(ScreenPolicy.isEnabled("on"))
    }

    @Test
    fun stored_value_round_trips() {
        assertTrue(ScreenPolicy.isEnabled(ScreenPolicy.stored(true)))
        assertFalse(ScreenPolicy.isEnabled(ScreenPolicy.stored(false)))
    }
}
