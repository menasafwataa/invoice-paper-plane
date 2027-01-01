package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.time.Instant

/**
 * **تعديل «الكاش اللي رجع» على مرتجع محفوظ لازم يحرّك الفلوس فعلًا**، وما يغيّرش أي حاجة تانية.
 *
 * ده العيب اللي اتلاقى في الويب: الحفظ بيقول «تم» والكاش بيفضل في الدرج. هنا الاختبار بيقيس:
 * رصيد الطرف بيتحرك بالفرق بالظبط، والإجمالي والرقم والبنود ما بيتغيّروش، وعدد المستندات زي ما هو.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ReturnRefundEditTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    private fun customer(s: BackupStore, name: String): BackupStore.PartyRow {
        val id = s.saveParty(
            BackupStore.PartyDraft(kind = "customer", name = name, phone = null, openingBalance = 0.0)
        )
        return s.partiesPage(0, 10, "customer", name).first { it.id == id }
    }

    @Test
    fun changing_the_cash_refund_moves_the_balance_and_nothing_else() {
        val s = store()
        val c = customer(s, "عميل مرتجع")
        fun draft(refund: Double) = BackupStore.InvoiceDraft(
            type = "sale_return",
            partyId = c.id,
            partyName = c.name,
            createdAt = Instant.now().toString(),
            lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 2.0, price = 500.0)),
            refundCash = refund,
        )
        val id = s.saveInvoice(draft(0.0))
        val before = s.partyStatement(c.id)!!.closing
        val d0 = s.invoiceDetail(id)!!
        assertEquals(1000.0, d0.total, 0.005)
        // مرتجع بكاش صفر: العميل مدين لنا بالكامل ⇒ رصيده بيقل ١٠٠٠
        assertEquals(-1000.0, before, 0.005)

        // **التعديل: ٤٠٠ كاش رجع**
        assertTrue(s.updateInvoice(id, draft(400.0)))

        val after = s.partyStatement(c.id)!!.closing
        val d1 = s.invoiceDetail(id)!!
        // الفلوس اتحركت بالفرق بالظبط
        assertEquals(400.0, after - before, 0.005)
        assertEquals(-600.0, after, 0.005)
        assertEquals(400.0, d1.refundCash, 0.005)
        // وما اتغيّرش أي حاجة تانية
        assertEquals(d0.number, d1.number)
        assertEquals(d0.total, d1.total, 0.005)
        assertEquals(d0.createdAt, d1.createdAt)
        assertEquals(1, s.countInvoices())
        assertEquals(1, d1.lines.size)
        assertEquals(2.0, d1.lines[0].qty, 0.005)

        // ورجّعها صفر تاني: الفلوس ترجع زي ما كانت
        assertTrue(s.updateInvoice(id, draft(0.0)))
        assertEquals(before, s.partyStatement(c.id)!!.closing, 0.005)
        assertEquals(0.0, s.invoiceDetail(id)!!.refundCash, 0.005)
    }

    /**
     * **سند ردّ الكاش موجود في القايمة مرة واحدة**، وبيتحدّث مع الكاش بدل ما يتكرر، وما بيحرّكش
     * الرصيد مرتين: الكاش محسوب على المستند، والسند مستثنى من حساب الرصيد (نفس قاعدة الويب).
     */
    @Test
    fun the_refund_has_one_voucher_row_that_follows_the_cash() {
        val s = store()
        val c = customer(s, "عميل تاني")
        val draft = BackupStore.InvoiceDraft(
            type = "sale_return", partyId = c.id, partyName = c.name,
            createdAt = Instant.now().toString(),
            lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = 300.0)),
            refundCash = 100.0,
        )
        val id = s.saveInvoice(draft)
        // المرتجع بياخد سند واحد للكاش (صرف للعميل)، ورصيده ما بيتأثرش بيه (الكاش على المستند)
        val v1 = s.refundVoucher(id)!!
        assertEquals(100.0, v1.second, 0.005)
        assertEquals("out", v1.third)
        assertEquals(-200.0, s.partyStatement(c.id)!!.closing, 0.005)
        assertTrue(s.updateInvoice(id, draft.copy(refundCash = 250.0)))
        // نفس السند، الرقم ما بيتغيّرش، والمبلغ بيتحرك مع الكاش
        val v2 = s.refundVoucher(id)!!
        assertEquals(v1.first, v2.first)
        assertEquals(250.0, v2.second, 0.005)
        assertEquals(250.0, s.invoiceDetail(id)!!.refundCash, 0.005)
        assertEquals(-50.0, s.partyStatement(c.id)!!.closing, 0.005)
        // ورجّع الكاش صفر: السند بيتشال
        assertTrue(s.updateInvoice(id, draft.copy(refundCash = 0.0)))
        assertEquals(null, s.refundVoucher(id))
        assertEquals(-300.0, s.partyStatement(c.id)!!.closing, 0.005)
    }

    /**
     * **المرتجع بكاش بيبان سطرين في الكشف** (زي الويب): المستند بقيمته، و«ردّ كاش مرتجع» بالكاش،
     * ومجموع أثرهم هو نفس أثر المستند — والرصيد الختامي ما بيتغيّرش.
     */
    @Test
    fun a_cash_refund_shows_as_its_own_line_and_collected_drops() {
        val s = store()
        val c = customer(s, "عميل كشف")
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "sale_return", partyId = c.id, partyName = c.name,
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = 1000.0)),
                refundCash = 400.0,
            )
        )
        val st = s.partyStatement(c.id)!!
        val cashRows = st.rows.filter { it.label == "ردّ كاش مرتجع" }
        assertEquals(1, cashRows.size)
        assertEquals(400.0, cashRows[0].effect, 0.005)
        // الأثر الكلي زي ما هو: −١٠٠٠ + ٤٠٠ = −٦٠٠
        assertEquals(-600.0, st.rows.sumOf { it.effect }, 0.005)
        assertEquals(-600.0, st.closing, 0.005)
        // والمحصّل بينزل بالكاش اللي رجع
        val row = s.partyReport("2000-01-01", "2100-01-01", "customer", 1000).first { it.partyId == c.id }
        assertEquals(-400.0, row.collected, 0.005)
        assertTrue(s.invoiceDetail(id)!!.refundCash == 400.0)
    }
}
