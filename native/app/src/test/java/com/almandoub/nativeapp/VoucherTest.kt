package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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
 * **السندات**: سند قبض وصرف بيتعملوا من التطبيق، بيرحّموا رصيد الطرف، وبيقلّلوا الباقي لو مربوطين
 * بفاتورة — والتعديل والحذف بيرجّعوا الأرقام زي ما كانت.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class VoucherTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use { s.importBackup(it) }
        return s
    }

    private fun party(s: BackupStore, name: String): BackupStore.PartyRow =
        s.partiesPage(0, 100000, "customer", name).first { it.name == name }

    @Test
    fun receipt_moves_the_balance_and_has_a_number() {
        val s = store()
        val customer = party(s, "اسلام سوبر ماركت الاسراء")
        val before = s.partyStatement(customer.id)!!.closing

        val id = s.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer",
                partyId = customer.id,
                amount = 300.0,
                method = "نقدي",
                createdAt = Instant.now().toString(),
            )
        )
        val rows = s.partyStatement(customer.id)!!.rows
        val voucher = rows.firstOrNull { it.isVoucher && it.number.startsWith("RC-") }
        assertNotNull(voucher)
        assertTrue(voucher!!.number, Regex("^RC-\\d{5,}$").matches(voucher.number))
        // سند قبض من عميل بينزّل اللي عليه
        assertEquals(before - 300.0, s.partyStatement(customer.id)!!.closing, 0.005)
        assertEquals(s.partyStatement(customer.id)!!.closing, rows.last().running, 0.005)
        assertTrue(s.deleteVoucher(id))
        assertEquals(before, s.partyStatement(customer.id)!!.closing, 0.005)
    }

    @Test
    fun voucher_linked_to_an_invoice_reduces_its_remaining() {
        val s = store()
        val customer = party(s, "اسلام سوبر ماركت الاسراء")
        val invoiceId = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = customer.id, partyName = customer.name,
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = 1000.0)),
            )
        )
        assertEquals(1000.0, s.invoiceDetail(invoiceId)!!.remaining!!, 0.005)
        s.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = customer.id, amount = 400.0, method = "نقدي",
                createdAt = Instant.now().toString(), invoiceId = invoiceId,
            )
        )
        assertEquals(600.0, s.invoiceDetail(invoiceId)!!.remaining!!, 0.005)
    }

    @Test
    fun editing_a_voucher_keeps_its_number_and_moves_the_balance() {
        val s = store()
        val customer = party(s, "اسلام سوبر ماركت الاسراء")
        val before = s.partyStatement(customer.id)!!.closing
        val id = s.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = customer.id, amount = 100.0, method = "نقدي",
                createdAt = Instant.now().toString(),
            )
        )
        val number = s.partyStatement(customer.id)!!.rows.last { it.isVoucher && it.amount == 100.0 }.number
        assertTrue(
            s.updateVoucher(
                id,
                BackupStore.VoucherDraft(
                    partyType = "customer", partyId = customer.id, amount = 250.0, method = "إنستاباي",
                    createdAt = Instant.now().toString(),
                ),
            )
        )
        val rows = s.partyStatement(customer.id)!!.rows.filter { it.isVoucher && it.amount == 250.0 }
        assertEquals(number, rows.first().number)
        assertEquals(before - 250.0, s.partyStatement(customer.id)!!.closing, 0.005)
    }

    @Test
    fun deleting_an_invoice_reverses_stock_and_balance() {
        val s = store()
        val customer = party(s, "اسلام سوبر ماركت الاسراء")
        val product = s.itemsPage(0, 5, "الاصيل تشكيلة ٢ج").first()
        val stockBefore = s.itemsPage(0, 5, "الاصيل تشكيلة ٢ج").first().onHand
        val before = s.partyStatement(customer.id)!!.closing
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = customer.id, partyName = customer.name,
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(product.id, product.name, product.unit, qty = 3.0, price = 20.0)),
            )
        )
        assertEquals(stockBefore - 3.0, s.itemsPage(0, 5, "الاصيل تشكيلة ٢ج").first().onHand, 0.005)
        assertNull(s.deleteInvoice(id))
        assertEquals(stockBefore, s.itemsPage(0, 5, "الاصيل تشكيلة ٢ج").first().onHand, 0.005)
        assertEquals(before, s.partyStatement(customer.id)!!.closing, 0.005)
        assertEquals(0, s.pageInvoices(0, 5, id).size)
        // والملف المصدَّر ما فيهوش الفاتورة
        val out = File(ctx.cacheDir, "v-export.json.gz")
        java.io.FileOutputStream(out).use { s.exportBackup(it) }
        AndroidDb.reset(ctx)
        val fresh = AndroidDb.get(ctx)
        FileInputStream(out).use { fresh.importBackup(it) }
        assertEquals(10832, fresh.countInvoices())
    }

    /** **عميل جديد**: بيتضاف للملف والقايمة، ورصيده الافتتاحي بيدخل الحساب، وبيتشال لوحده. */
    @Test
    fun adding_a_customer_with_an_opening_balance() {
        val s = store()
        val before = s.countParties("customer")
        val id = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل تجريبي", phone = "0100", openingBalance = 250.0))
        assertEquals(before + 1, s.countParties("customer"))
        val row = s.partiesPage(0, 100000, "customer", "عميل تجريبي").first()
        assertEquals(250.0, row.balance, 0.005)
        assertEquals("0100", row.phone)
        // يتعدّل: الاسم والتليفون
        assertTrue(s.updateParty(id, BackupStore.PartyDraft(kind = "customer", name = "عميل تجريبي ٢", phone = "0101", openingBalance = 250.0)))
        assertEquals("عميل تجريبي ٢", s.partiesPage(0, 10, "customer", "عميل تجريبي ٢").first().name)
        // ويتشال لأن مفيش عليه مستندات… بس رصيده ٢٥٠ فبيترفض
        assertTrue(s.deleteParty(id) != null)
        assertTrue(s.updateParty(id, BackupStore.PartyDraft(kind = "customer", name = "عميل تجريبي ٢", openingBalance = 0.0)))
        assertNull(s.deleteParty(id))
        assertEquals(before, s.countParties("customer"))
        // والملف المصدَّر فيه العدد الأصلي
        val out = File(ctx.cacheDir, "party-export.json.gz")
        java.io.FileOutputStream(out).use { s.exportBackup(it) }
        AndroidDb.reset(ctx)
        val fresh = AndroidDb.get(ctx)
        FileInputStream(out).use { fresh.importBackup(it) }
        assertEquals(before, fresh.countParties("customer"))
    }

    /** طرف عليه مستندات ما يتشالش. */
    @Test
    fun a_party_with_documents_cannot_be_deleted() {
        val s = store()
        val customer = party(s, "اسلام سوبر ماركت الاسراء")
        assertTrue(s.deleteParty(customer.id) != null)
    }

    /** **صنف جديد**: بيتضاف بكارتة كاملة (وحدة كبيرة وأسعار)، ويتعدّل، والحذف بيترفض لو ليه حركة. */
    @Test
    fun adding_an_item_and_editing_it() {
        val s = store()
        val before = s.countItems()
        val id = s.saveItem(
            BackupStore.ItemDraft(
                name = "صنف تجريبي", code = "T-1", unit = "قطعة",
                unit2Name = "كرتونة", unit2Factor = 12.0, unit2Price = 240.0,
                salePrice = 25.0, costPrice = 18.0, minQty = 5.0, qty = 30.0,
            )
        )
        assertEquals(before + 1, s.countItems())
        val d = s.itemDetail(id)!!
        assertEquals("كرتونة", d.unit2Name)
        assertEquals(12.0, d.unit2Factor, 0.001)
        assertEquals(25.0, d.salePrice, 0.001)
        assertEquals(30.0, d.onHand, 0.005)
        assertTrue(s.updateItem(id, BackupStore.ItemDraft(name = "صنف تجريبي ٢", salePrice = 27.0, qty = 30.0)))
        assertEquals(27.0, s.itemDetail(id)!!.salePrice, 0.001)
        assertNull(s.deleteItem(id))
        assertEquals(before, s.countItems())
        // صنف مستخدم في فاتورة ما يتشالش
        val used = s.itemsPage(0, 5, "الاصيل تشكيلة ٢ج").first()
        assertTrue(s.deleteItem(used.id) != null)
    }

    /** **الجرد**: الكمية المخزّنة تبقى اللي اتعدّ، وتتسجل حركة، والمستندات بعدها لسه بتحرّك الرصيد. */
    @Test
    fun a_stock_count_sets_the_quantity_and_keeps_moving() {
        val s = store()
        val product = s.itemsPage(0, 5, "الحمد ابيض ٥٠٠ جم").first()
        val changed = s.applyCount(listOf(BackupStore.CountLine(product.id, 40.0)))
        assertEquals(1, changed)
        assertEquals(40.0, s.itemsPage(0, 5, "الحمد ابيض ٥٠٠ جم").first().onHand, 0.005)
        assertEquals(0, s.applyCount(listOf(BackupStore.CountLine(product.id, 40.0))))
        // فاتورة بعد الجرد بتنقص من الرصيد
        val customer = party(s, "اسلام سوبر ماركت الاسراء")
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = customer.id, partyName = customer.name,
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(product.id, product.name, product.unit, qty = 5.0, price = 78.0)),
            )
        )
        assertEquals(35.0, s.itemsPage(0, 5, "الحمد ابيض ٥٠٠ جم").first().onHand, 0.005)
    }
}
