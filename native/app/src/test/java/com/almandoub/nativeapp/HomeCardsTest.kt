package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.FileInputStream

/**
 * **كروت الرئيسية الأربعة على ملف مينا الحقيقي** (٢ يناير ٢٠٢٧).
 *
 * الأرقام دي مينا بعتها بنفسه كاختبار قبول:
 *   مستحقات الموردين **٥٬١٧٦٬٠٩٩٫٤٢** · مستحقات العملاء **٢٬١٩١٬٩٩٣٫٦٥** (بعد خصم أرصدة دائنة ٣٬٨٩٧).
 *
 * والقاعدة الأهم: الكارت **ما بيحسبش بنفسه** — نفس `SUM(balance)` اللي شاشة الحسابات بتعرضه.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class HomeCardsTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use {
            s.importBackup(it)
        }
        return s
    }

    /**
     * **الأرقام على ملف ٢٨/١٢ مش أرقام السكرين شوت.**
     *
     * مينا بعت صورة فيها ٥٬١٧٦٬٠٩٩٫٤٢ و٢٬١٩١٬٩٩٣٫٦٥، بس دي من **البرنامج القديم على بياناته
     * الحالية**، والملف اللي عندنا أقدم (٢٨ ديسمبر). على الملف ده الأرقام ١٣٧٬٥١٢٫٦٨ و
     * ٩٤٬٣٩١٫٠٣. فالتست ما بيدّعيش إن الكارت بيطلع رقم الصورة — بيثبت إن الكارت **بيقرا نفس
     * رقم شاشة الحسابات بالحرف** (تست `b`)، وإن الخصم بيظهر لما يكون فيه خصم.
     */
    @Test
    fun a_the_cards_carry_the_backups_own_numbers_and_the_credit_note() {
        val s = store()
        val c = s.homeCards(today = "2026-12-28", monthFrom = "2026-12-01", monthTo = "2026-12-28")
        println("HOME CARDS → suppliers=" + c.supplierDue + " customers=" + c.customerDue + " credits=" + c.customerCredits)
        assertEquals("مستحقات الموردين على ملف ٢٨/١٢", 137_512.68, c.supplierDue, 0.01)
        assertEquals("مستحقات العملاء على ملف ٢٨/١٢", 94_391.03, c.customerDue, 0.01)
        assertEquals("الأرصدة الدائنة اللي اتخصمت", 750.0, c.customerCredits, 0.01)
    }

    @Test
    fun b_each_card_reads_the_same_number_the_accounts_screen_shows() {
        val s = store()
        val c = s.homeCards(today = "2026-12-28", monthFrom = "2026-12-01", monthTo = "2026-12-28")
        // نفس دالة شاشة الحسابات بالحرف (`partyTotals` = `SUM(balance)`) — مفيش حساب تاني.
        assertEquals("كارت الموردين = إجمالي أرصدة الموردين", s.partyTotals("supplier").first, c.supplierDue, 0.001)
        assertEquals("كارت العملاء = إجمالي أرصدة العملاء", s.partyTotals("customer").first, c.customerDue, 0.001)
    }

    @Test
    fun c_sales_are_the_reports_definition_and_the_ranges_add_up() {
        val s = store()
        val whole = s.salesIn("2026-12-01", "2026-12-28")
        var sum = 0.0
        for (d in 1..28) {
            val day = "2026-12-" + d.toString().padStart(2, '0')
            sum += s.salesIn(day, day)
        }
        // البيع ناقص المرتجع، ومجموع الأيام = مجموع الشهر (مفيش يوم بيتحسب مرتين ولا بيتنسى).
        assertEquals("مجموع الأيام = مجموع الشهر", whole, sum, 0.02)
        assertTrue("مبيعات الشهر موجبة على بياناته", whole > 0.0)
        // كارت «النهاردة» = مبيعات يوم واحد بالحرف.
        assertEquals("كارت اليوم = مبيعات اليوم", s.salesIn("2026-12-28", "2026-12-28"),
            s.homeCards("2026-12-28", "2026-12-01", "2026-12-28").todaySales, 0.001)
    }
}
