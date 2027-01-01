package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **حارس الحساب الكامل**: فوق حد معين الحساب الكامل بيرمي استثناء واضح بدل ما يموت رام،
 * وكل المسارات غير الحفظ (الترقية، الاستعادة، زر «أعد الحساب») بتمشي بالدفعات.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class DerivedGuardTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    @Test
    fun fullPassStopsWithClearErrorWhenOverLimit() {
        val s = store()
        s.derivedMaxInvoices = -1 // أي قاعدة عدّت الحد
        try {
            s.derivedPassMs()
            fail("الحساب الكامل كان لازم يتوقف")
        } catch (e: BackupStore.DerivedTooLarge) {
            assertTrue("الرسالة لازم تشرح البديل: ${e.message}", (e.message ?: "").contains("بالدفعات"))
        }
    }

    @Test
    fun manualRecomputeFallsBackToBatches() {
        val s = store()
        s.derivedMaxInvoices = -1
        // زر «أعد الحساب» ما يقعش: بيمشي بالدفعات.
        s.recomputeAll()
    }

    @Test
    fun bigDataShowsUserFacingNotice() {
        val s = store()
        s.derivedMaxInvoices = -1
        var msg: String? = null
        s.onBigDataNotice = { msg = it }
        s.recomputeAll()
        assertTrue("لازم رسالة للمستخدم توضّح إن البرنامج شغال: $msg", (msg ?: "").contains("على مراحل"))
    }

    @Test
    fun smallDatabaseStillRunsFullPass() {
        val s = store()
        s.derivedPassMs() // قاعدة فاضية تحت الحد الافتراضي
    }
}
