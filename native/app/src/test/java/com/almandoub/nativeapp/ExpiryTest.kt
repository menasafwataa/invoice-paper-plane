package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.io.FileInputStream

/**
 * **صلاحية الصنف**: البند اللي مالوش تاريخ **ما بيدخلش** — ما بنخترعش تاريخ.
 * وملف مينا مفيهوش ولا تاريخ انتهاء، فالنتيجة على ملفه لازم تكون فاضية بالحرف.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ExpiryTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use { s.importBackup(it) }
        return s
    }

    @Test
    fun his_file_has_no_expiry_dates_so_nothing_is_invented() {
        val s = store()
        val rows = s.expiringLines(30, "2026-12-31")
        assertEquals("مفيش تواريخ انتهاء في ملفه ⇒ مفيش صفوف", 0, rows.size)
    }

    @Test
    fun the_day_math_and_the_words_are_the_same_as_the_current_program() {
        val s = store()
        assertEquals(0, s.daysBetween("2026-12-31", "2026-12-31"))
        assertEquals(1, s.daysBetween("2026-12-31", "2027-01-01"))
        assertEquals(-2, s.daysBetween("2026-12-31", "2026-12-29"))
        assertEquals(31, s.daysBetween("2026-12-01", "2027-01-01"))
        assertEquals("بينتهي النهاردة", s.expiryLabel(0))
        assertEquals("بينتهي بكرة", s.expiryLabel(1))
        assertEquals("فاضل 12 يوم", s.expiryLabel(12))
        assertEquals("انتهى من 3 يوم", s.expiryLabel(-3))
    }

    /** بند بتاريخ انتهاء بيتخزن وبيطلع في التنبيه — واللي من غير تاريخ ما بيطلعش. */
    @Test
    fun a_line_with_an_expiry_date_is_stored_and_reported() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        // مستند شرا فيه تاريخ انتهاء على البند
        val json = """{"invoices":[{"id":"p1","invoice_type":"purchase","party_name":"مورد","total":100,"created_at":"2026-12-20T10:00:00Z"}],
            "invoice_items":[{"id":"l1","invoice_id":"p1","product_name":"جبنة","unit":"قطعة","qty":5,"price":20,"total":100,"expiry_date":"2027-01-10"},
                             {"id":"l2","invoice_id":"p1","product_name":"لبن","unit":"قطعة","qty":2,"price":10,"total":20}]}"""
        val f = File(ctx.cacheDir, "expiry.json.gz")
        java.util.zip.GZIPOutputStream(f.outputStream()).use { it.write(json.toByteArray()) }
        FileInputStream(f).use { s.importBackup(it) }

        val rows = s.expiringLines(30, "2026-12-31")
        assertEquals(1, rows.size)
        assertEquals("جبنة", rows[0].productName)
        assertEquals(10, rows[0].daysLeft)
        assertEquals("2027-01-10", rows[0].expiry)
        assertEquals("مورد", rows[0].supplier)
    }
}
