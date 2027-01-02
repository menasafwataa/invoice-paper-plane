package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File

/**
 * **بوابة «الملف مقابل أرقام الجهاز» ما تتخطاش بصمت** (ob-111j · قرار ب٣-٢٥).
 *
 * قبل كده لو مقبض القراءة رجع `null`، `RestoreFlow` كان بيكمل بـ`before = null`، و`inspect`
 * بيقارن الملف ببيانه هو بس — يعني ممكن نستبدل ١٣ ألف مستند بـ٤٠٠٠ ونقول «كل الأرقام مطابقة».
 * دلوقتي: قاعدة فيها بيانات + مقبض مش شغّال ⇒ **رفض**، والقاعدة ما اتلمستش.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class RestoreGateTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun a_database_with_data_is_not_replaced_without_device_numbers() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل قديم"))
        val invoicesBefore = s.countInvoices()
        val partiesBefore = s.countParties("customer")

        val dummy = File.createTempFile("restore-gate", ".json.gz")
        dummy.writeBytes(byteArrayOf(1, 2, 3))
        RestoreFlow.forceNoDeviceNumbersForTests = true
        try {
            val result = RestoreFlow.run(ctx, dummy, s) { }
            assertFalse("الاستعادة اترفضت", result.ok)
            assertTrue(
                "والرسالة تقول السبب: " + result.headline,
                result.headline.contains("مش قادر أقرا أرقام الجهاز"),
            )
        } finally {
            RestoreFlow.forceNoDeviceNumbersForTests = false
            dummy.delete()
        }
        val after = AndroidDb.get(ctx)
        assertEquals("الفواتير زي ما هي", invoicesBefore, after.countInvoices())
        assertEquals("الأطراف زي ما هي", partiesBefore, after.countParties("customer"))
    }
}
