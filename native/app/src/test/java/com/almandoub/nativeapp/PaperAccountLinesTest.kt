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
import java.time.Instant

/**
 * **ورقة المرتجع: خمسة سطور بتقفل على بعضها، والمسار اللي بيطبع هو `accountLines` — مش `blockFor`.**
 *
 * الحالة: عميل رصيده ١٠٠٠، وعليه مرتجع بيع ٢٠٠.
 * - من غير كاش رجع: 1000 · 200 · 800 · 0 · **800**
 * - بكاش رجع ٢٠٠: 1000 · 200 · 800 · **ردّ كاش 200** · **1000**
 *
 * و`Paper.blockFor` (اللي بياخد `d.remaining`، والمخزّن **صفر** لكل مرتجع — `BackupStore.kt:643`)
 * لو اتوصّل بالورق هيطبع «الباقي 0.00» تحت إجمالي ٨٠٠. التست ده بيفشل لو ده حصل: بيقارن
 * اللي الورق بيطبعه فعلًا بسطور `accountLines` واحد واحد، وبيمنع سطر «الباقي».
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class PaperAccountLinesTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    /** الرقم على الورقة بقى معاه رمز العملة (من `Paper.money`) — الرقم نفسه هو اللي بيتقارن. */
    private fun amount(v: Double): String = Paper.amount(v) + Currency.suffix()

    private fun customer(s: BackupStore, name: String): BackupStore.PartyRow {
        val id = s.saveParty(
            BackupStore.PartyDraft(kind = "customer", name = name, phone = null, openingBalance = 1000.0)
        )
        return s.partiesPage(0, 10, "customer", name).first { it.id == id }
    }

    private fun returnDraft(c: BackupStore.PartyRow, refund: Double) = BackupStore.InvoiceDraft(
        type = "sale_return",
        partyId = c.id,
        partyName = c.name,
        createdAt = Instant.now().toString(),
        lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = 200.0)),
        refundCash = refund,
    )

    /** السطور الخمسة بأسمائها وقيمها — من غير كاش رجع. */
    @Test
    fun a_return_without_cash_ends_on_800_not_zero() {
        val s = store()
        val c = customer(s, "عميل ورقة ١")
        val d = s.invoiceDetail(s.saveInvoice(returnDraft(c, 0.0)))!!

        assertEquals(200.0, d.total, 0.005)
        assertEquals(1000.0, d.previousBalance, 0.005)
        assertEquals(800.0, d.balanceAfter, 0.005)

        val lines = Paper.accountLines(d)
        assertEquals("عدد سطور الورقة", 5, lines.size)
        assertTrue(lines[0].label, lines[0].label.startsWith("الحساب السابق"))
        assertEquals(amount(1000.00), lines[0].value)
        assertEquals("اجمالي الفاتورة", lines[1].label)
        assertEquals(amount(200.00), lines[1].value)
        assertTrue(lines[2].label, lines[2].label.startsWith("الاجمالي"))
        assertEquals(amount(800.00), lines[2].value)
        assertEquals("المدفوع", lines[3].label)
        assertEquals(amount(0.00), lines[3].value)
        assertTrue(lines[4].label, lines[4].label.startsWith("الحساب الحالي"))
        assertEquals(amount(800.00), lines[4].value)
    }

    /** وبكاش رجع ٢٠٠: السطر الرابع بيقول «ردّ كاش 200» والخامس بيرجع ١٠٠٠. */
    @Test
    fun a_return_with_cash_shows_the_refund_line_and_ends_on_the_old_balance() {
        val s = store()
        val c = customer(s, "عميل ورقة ٢")
        val d = s.invoiceDetail(s.saveInvoice(returnDraft(c, 200.0)))!!

        assertEquals(200.0, d.total, 0.005)
        assertEquals(1000.0, d.balanceAfter, 0.005)

        val lines = Paper.accountLines(d)
        assertEquals("عدد سطور الورقة", 5, lines.size)
        assertEquals(amount(1000.00), lines[0].value)
        assertEquals(amount(800.00), lines[2].value)
        assertEquals("ردّ كاش", lines[3].label)
        assertEquals(amount(200.00), lines[3].value)
        assertEquals(amount(1000.00), lines[4].value)
    }

    /**
     * **حارس المسار**: الورق المطبوع (مشاركة · A4 · حراري) بيطلع نفس سطور `accountLines` بالحرف.
     * لو حد وصّل `blockFor` بالورق، السطور دي مش هتتلاقى والتست يفشل — وممنوع يظهر سطر «الباقي».
     */
    @Test
    fun every_paper_prints_the_account_lines_and_never_the_dead_block() {
        val s = store()
        val c = customer(s, "عميل ورقة ٣")
        val ids = listOf(s.saveInvoice(returnDraft(c, 0.0)), s.saveInvoice(returnDraft(c, 200.0)))

        for (id in ids) {
            val d = s.invoiceDetail(id)!!
            val lines = Paper.accountLines(d)
            assertEquals(5, lines.size)

            val share = Paper.shareText(d, Paper.Ctx("متجر"))
            for (l in lines) {
                assertTrue("سطر ناقص من المشاركة: ${l.label}", share.contains("${l.label}: ${l.value}"))
            }
            assertFalse("الورق بيطبع سطر «الباقي» بتاع blockFor", share.contains("الباقي:"))

            val html = Paper.printHtml(d, Paper.Ctx("متجر"))
            for (l in lines) {
                assertTrue("سطر ناقص من A4: ${l.label}", html.contains(l.label) && html.contains(l.value))
            }
            assertFalse(html.contains("الباقي"))

            val thermal = Paper.thermalHtml(d, Paper.Ctx("متجر"))
            for (l in lines) {
                assertTrue("سطر ناقص من الحراري: ${l.label}", thermal.contains(l.label) && thermal.contains(l.value))
            }
            assertFalse(thermal.contains("الباقي"))
        }
    }
}
