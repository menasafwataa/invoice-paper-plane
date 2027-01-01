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
 * **الهارنس بيقيس على نسخة**: القياس ما يسيبش فاتورة ولا يغيّر رقم، وبيطلّع أرقام للعمليات
 * اللي الشاشات بتعملها على بياناته الحقيقية.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class SpeedHarnessTest {

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun it_times_the_same_work_the_screens_do_and_leaves_his_data_alone() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use {
            s.importBackup(it)
        }
        val before = s.countInvoices()
        val readings = SpeedHarness.measure(ctx)
        val labels = readings.map { it.label }
        assertTrue("قايمة الفواتير اتقاست", labels.any { it.startsWith("فتح قايمة الفواتير") })
        assertTrue("المستند اتقاس", labels.any { it == "فتح مستند فاتورة" })
        assertTrue("الأطراف اتقاست", labels.any { it.startsWith("فتح قايمة الأطراف") })
        assertTrue("التقرير اتقاس", labels.any { it.startsWith("تقرير ربح الأصناف") })
        assertTrue("الحفظ اتقاس", labels.any { it == "حفظ فاتورة" })
        assertTrue("مفيش فشل في القياس", labels.none { it == "القياس وقف" })
        assertTrue("القياس ساب عدده زي ما هو", before == s.countInvoices())
        val page = readings.first { it.label.startsWith("فتح قايمة الفواتير") }
        println("SPEED " + readings.joinToString(" | ") { it.label + "=" + it.ms + "ms" + (if (it.note.isNotEmpty()) " (" + it.note + ")" else "") })
        assertTrue("قايمة الفواتير أسرع من ٣ ثواني", page.ms < 3000)
    }
}
