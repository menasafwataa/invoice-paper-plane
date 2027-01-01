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
import java.time.Instant

/**
 * **سجل الحركة جوه المستند**: صف لكل حقل اتغيّر — مين، إمتى، والقيمة قبل وبعد.
 * مش قايمة عامة بتقول «تم التعديل» من غير تفاصيل.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ActivityLogTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    private fun party(s: BackupStore, name: String) =
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = name, phone = null, openingBalance = 0.0))

    @Test
    fun creating_and_editing_an_invoice_writes_what_changed() {
        val s = store()
        val pid = party(s, "عميل السجل")
        fun draft(price: Double, paid: Double) = BackupStore.InvoiceDraft(
            type = "credit_sale", partyId = pid, partyName = "عميل السجل",
            createdAt = Instant.now().toString(),
            lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = price)),
            paid = paid,
        )
        val id = s.saveInvoice(draft(100.0, 0.0))
        val created = s.logFor(id)
        assertEquals(1, created.size)
        assertEquals("إنشاء", created[0].action)

        // تعديل السعر والمدفوع
        assertTrue(s.updateInvoice(id, draft(250.0, 50.0)))
        val after = s.logFor(id)
        assertTrue("لازم يبقى فيه صفوف تعديل", after.any { it.action == "تعديل" })
        val fields = after.filter { it.action == "تعديل" }.map { it.field }
        assertTrue("الإجمالي لازم يبان إنه اتغيّر", fields.contains("الإجمالي"))
        assertTrue("المدفوع لازم يبان إنه اتغيّر", fields.contains("المدفوع"))
        val total = after.first { it.field == "الإجمالي" }
        assertEquals("100.00", total.oldValue)
        assertEquals("250.00", total.newValue)
        // ومفيش صف لحقل ما اتغيّرش
        assertTrue("الطرف ما اتغيّرش فمافيش صف ليه", fields.none { it == "الطرف" })
    }

    @Test
    fun an_edit_that_changes_nothing_still_leaves_a_trace() {
        val s = store()
        val pid = party(s, "عميل تاني")
        val draft = BackupStore.InvoiceDraft(
            type = "credit_sale", partyId = pid, partyName = "عميل تاني",
            createdAt = Instant.now().toString(),
            lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = 100.0)),
        )
        val id = s.saveInvoice(draft)
        assertTrue(s.updateInvoice(id, draft))
        val log = s.logFor(id)
        assertTrue("الحفظ من غير تغيير مسجّل", log.any { it.field.contains("من غير تغيير") })
    }

    @Test
    fun a_voucher_edit_says_which_field_moved() {
        val s = store()
        val pid = party(s, "عميل السند")
        val id = s.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = pid, amount = 300.0, method = "cash",
                createdAt = Instant.now().toString(),
            ),
        )
        assertEquals(1, s.logFor(id).count { it.action == "إنشاء" })
        assertTrue(
            s.updateVoucher(
                id,
                BackupStore.VoucherDraft(
                    partyType = "customer", partyId = pid, amount = 450.0, method = "cash",
                    createdAt = Instant.now().toString(),
                ),
            ),
        )
        val edited = s.logFor(id).filter { it.action == "تعديل" }
        assertTrue("المبلغ لازم يبان", edited.any { it.field == "المبلغ" })
        val amount = edited.first { it.field == "المبلغ" }
        assertEquals("300.00", amount.oldValue)
        assertEquals("450.00", amount.newValue)
        assertTrue("الطريقة ما اتغيّرتش فمافيش صف ليها", edited.none { it.field == "طريقة الدفع" })
    }

    @Test
    fun changing_an_item_price_leaves_the_old_price_in_the_log() {
        val s = store()
        val id = s.saveItem(BackupStore.ItemDraft(name = "صنف السجل", salePrice = 20.0, costPrice = 12.0, qty = 5.0))
        assertTrue(
            s.updateItem(
                id,
                BackupStore.ItemDraft(name = "صنف السجل", salePrice = 25.0, costPrice = 12.0, qty = 5.0),
            ),
        )
        val edited = s.logFor(id).filter { it.action == "تعديل" }
        assertEquals("صف واحد بس: سعر البيع", 1, edited.size)
        assertEquals("سعر البيع", edited[0].field)
        assertEquals("20.00", edited[0].oldValue)
        assertEquals("25.00", edited[0].newValue)
    }

    @Test
    fun deleting_an_invoice_keeps_its_log() {
        val s = store()
        val pid = party(s, "عميل الحذف")
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = pid, partyName = "عميل الحذف",
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = 80.0)),
            ),
        )
        assertEquals(null, s.deleteInvoice(id))
        val log = s.logFor(id)
        assertTrue("الحذف مسجّل", log.any { it.action == "حذف" })
        assertEquals("إنشاء", log.last().action)
    }

    /** **الاستيراد مش حركة**: ملفه بيتقرا زي ما هو، فمافيش ولا صف سجل على ١٠٨٣٢ فاتورة. */
    @Test
    fun importing_his_real_file_writes_no_log_rows() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val f = RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")
        FileInputStream(f).use { s.importBackup(it) }
        assertEquals("الاستيراد مالوش صفوف في السجل", 0, s.countLog())
    }
}
