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

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun it_times_the_same_work_the_screens_do_and_leaves_his_data_alone() {
        // **القياس ده على قاعدة حقيقية مشفّرة** — SQLCipher مش بيتحمّل على الـJVM، فالتست
        // بيتخطى نفسه هنا وبيتنفذ على التليفون (زي CipherProbeTest). (١ يناير ٢٠٢٧)
        // **مش نجاح — تخطي صريح**: القياس الحقيقي على التليفون (قاعدة مشفّرة).
        // التست اللي تحت بيتأكد إن الهارنس بيقول ده بنفسه بدل ما يرجّع أرقام وهمية.
        org.junit.Assume.assumeTrue("SQLCipher مش متاح في بيئة الاختبار — القياس على التليفون بس", false)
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

    /**
     * **التخطي مقصود ومعلن**: الهارنس بيرجّع سطر واحد بيقول إن القياس على التليفون بس، بدل ما
     * يرجّع قياس على قاعدة عادية ويبقى رقم غلط. (١ يناير ٢٠٢٧)
     */
    @org.junit.Test
    fun the_harness_says_out_loud_that_it_cannot_measure_here() {
        val readings = SpeedHarness.measure(RuntimeEnvironment.getApplication())
        org.junit.Assert.assertEquals(1, readings.size)
        org.junit.Assert.assertEquals("القياس على التليفون بس", readings[0].label)
    }
}
