package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.io.FileInputStream

/**
 * **بنود الفاتورة مقابل إجماليها**: هل الخلاف موجود في الملف الأصلي نفسه ولا الاستيراد هو اللي
 * كسره؟ الرقمين لازم يتقالوا مع بعض قبل أي كلام لمينا.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class LineSumTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun lines_versus_totals_after_import() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use { s.importBackup(it) }
        val stats = s.lineSumCheck()
        println(
            "DB_LINESUM: saleInvoices=" + stats.invoices + " withLines=" + stats.withLines +
                " disagree=" + stats.disagree + " zeroLines=" + stats.zeroLines +
                " largestId=" + stats.largestId + " largestNumber=" + stats.largestNumber +
                " largestTotal=" + stats.largestTotal + " largestLines=" + stats.largestLines
        )
        assertTrue(stats.invoices > 0)
    }
}
