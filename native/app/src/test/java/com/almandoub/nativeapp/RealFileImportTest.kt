package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.io.FileInputStream

/**
 * استيراد **ملف مينا الحقيقي** على SQLite بتاعة أندرويد (مش الهارنس)، والتأكد من الفواتير
 * اللي الشاشة عرضتها غلط على تليفونه.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class RealFileImportTest {

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val f = File("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")
        FileInputStream(f).use { s.importBackup(it) }
        return s
    }

    @Test
    fun real_file_on_android_sqlite() {
        val s = store()
        assertEquals(10832, s.countInvoices())

        val broken = s.pageInvoices(0, 100000, "L-PU-12790").firstOrNull()
        assertNotNull(broken)
        val d1 = s.invoiceDetail(broken!!.id)!!
        assertEquals(13, d1.lines.size)
        assertEquals(6986.5, d1.total, 0.001)

        val noNumber = s.pageInvoices(0, 100000, "CR-10721").firstOrNull()
        assertNotNull(noNumber)
        assertEquals("CR-10721", noNumber!!.number)
        assertEquals(6, s.invoiceDetail(noNumber.id)!!.lines.size)

        val mixed = s.pageInvoices(0, 100000, "L-CR-16709").firstOrNull()
        assertNotNull(mixed)
        // **القايمة بتعرض إجمالي الفاتورة نفسه** (٦٢٤٠)، ومجموع البنود (٥٧٦٩) رقم تاني بيتعرض
        // في شاشة الفاتورة بس مع تحذير بالفرق.
        assertEquals(6240.0, mixed!!.total, 0.001)
        assertEquals(5769.0, mixed.linesSum, 0.001)
        assertEquals(11, mixed.linesCount)
        assertEquals(11, s.invoiceDetail(mixed.id)!!.lines.size)
    }
}
