package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **الدور من الذاكرة، مش من الـKeystore** (`D11`، ١ يناير ٢٠٢٧).
 *
 * `role()` كان بينادي `SecureStore.migrate` كل مرة، و`can()` بتنادي `roleOf()` — يعني كل فحص
 * صلاحية في كل شاشة، وكل دوسة على ميزة مدفوعة، كانوا بيفتحوا الـAndroid Keystore على الخيط
 * الرئيسي. الاختبار ده بيعدّ نداءات الـKeystore بنفسه، مش بيثق في الوصف.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class StoreInfoRoleCacheTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun twenty_permission_checks_touch_the_keystore_zero_times_after_the_first_read() {
        StoreInfo.warmRole(ctx) // التهيئة اللي بتحصل في `AlmandoubApp`
        val before = SecureStore.keystoreCalls
        repeat(20) { StoreInfo.can(ctx, "reports") }
        assertEquals("مفيش أي نداء Keystore بعد أول قراءة", before, SecureStore.keystoreCalls)
    }

    @Test
    fun the_role_is_read_once_and_after_that_from_memory() {
        StoreInfo.warmRole(ctx)
        val afterWarm = SecureStore.keystoreCalls
        repeat(5) { StoreInfo.role(ctx) }
        assertEquals(afterWarm, SecureStore.keystoreCalls)
    }

    @Test
    fun the_availability_answer_is_cached_too() {
        SecureStore.available(ctx)
        val before = SecureStore.keystoreCalls
        repeat(5) { SecureStore.available(ctx) }
        assertEquals("سؤال «التخزين المحمي متاح؟» بيتحسب مرة واحدة", before, SecureStore.keystoreCalls)
    }

    @Test
    fun changing_the_role_clears_the_cache_and_the_new_role_applies() {
        StoreInfo.warmRole(ctx)
        assertTrue("المالك بيشوف الأرباح", StoreInfo.can(ctx, "profits"))
        // **الرقم السري ٦ أرقام على الأقل** (`RoleSwitch.PIN_MIN`) — «4321» بيرجع «٦ أرقام على الأقل»
        // وده اللي كان بيفشّل التست، مش الكاش.
        assertNull(StoreInfo.setRolePin(ctx, "432100"))
        assertNull("تغيير الدور للمندوب", StoreInfo.changeRole(ctx, Role.REP, "432100"))
        assertEquals("الدور الجديد بيتقرا من الكاش المتفضّي", Role.REP.key, StoreInfo.role(ctx))
        assertFalse("المندوب مش بيشوف الأرباح", StoreInfo.can(ctx, "profits"))
    }
}
