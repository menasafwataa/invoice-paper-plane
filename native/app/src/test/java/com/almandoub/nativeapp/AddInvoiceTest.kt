package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.time.Instant

/**
 * **إضافة وتعديل فاتورة** على ملف مينا الحقيقي: الرقم، الرصيد، البنود، المخزون، والملف المصدَّر.
 * القاعدة اللي بيحرسها الاختبار: اللي على الشاشة = اللي في القاعدة = اللي في الملف اللي بيطلع.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class AddInvoiceTest {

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
    fun add_sale_then_edit_it() {
        val s = store()
        val customer = party(s, "اسلام سوبر ماركت الاسراء")
        val before = customer.balance
        val product = s.itemsPage(0, 5, "الحمد ابيض ٥٠٠ جم").first()
        val stockBefore = product.onHand

        val draft = BackupStore.InvoiceDraft(
            type = "credit_sale",
            partyId = customer.id,
            partyName = customer.name,
            createdAt = Instant.now().toString(),
            lines = listOf(
                BackupStore.DraftLine(product.id, product.name, "قطعة", qty = 4.0, price = 78.0, unitFactor = 1.0),
                BackupStore.DraftLine(null, "صنف بلا كارت", null, qty = 2.0, price = 50.0),
            ),
            discount = 12.0,
            paid = 100.0,
        )
        // 4×78 + 2×50 = 412، ناقص خصم 12 = 400
        assertEquals(400.0, draft.total, 0.001)

        val id = s.saveInvoice(draft)
        val d = s.invoiceDetail(id)!!

        // الرقم: أكبر رقم آجل + ١، بخمس خانات
        assertTrue(d.number, Regex("^L-CR-\\d{5,}$").matches(d.number))
        assertEquals("L-CR-16730", d.number)

        // الرصيد والحساب
        // الحساب بيزيد بالأثر (الإجمالي − المدفوع) = ٣٠٠، مش بالإجمالي.
        assertEquals(before + 300.0, s.partyStatement(customer.id)!!.closing, 0.005)
        assertEquals(before, d.previousBalance, 0.005)
        assertEquals(before + 300.0, d.balanceAfter, 0.005)
        assertEquals(400.0, d.total, 0.001)
        assertEquals(100.0, d.paidShown, 0.001)
        assertEquals(300.0, d.remaining!!, 0.005)

        // المخزون نزل بالكمية (٤)
        assertEquals(stockBefore - 4.0, s.itemsPage(0, 5, "الحمد ابيض ٥٠٠ جم").first().onHand, 0.005)

        // البلوك المحفوظ على الفاتورة = نفس أرقام الشاشة
        assertNotNull(d.balanceBlockJson)
        assertTrue(d.balanceBlockJson!!.contains("\"previous\""))

        // **الملف المصدَّر فيه الفاتورة** — نصدّر ونستورد في قاعدة جديدة
        val out = File(ctx.cacheDir, "export.json.gz")
        FileOutputStream(out).use { s.exportBackup(it) }
        AndroidDb.reset(ctx)
        val fresh = AndroidDb.get(ctx)
        FileInputStream(out).use { fresh.importBackup(it) }
        val back = fresh.pageInvoices(0, 5, "L-CR-16730").firstOrNull()
        assertNotNull("الفاتورة مش في الملف المصدَّر", back)
        assertEquals(400.0, back!!.total, 0.001)
        assertEquals(2, fresh.invoiceDetail(back.id)!!.lines.size)
        assertEquals(before + 300.0, fresh.partyStatement(customer.id)!!.closing, 0.005)

        // **تعديل**: الكمية بقت ٦ والخصم صفر ⇒ 6×78 + 100 = 568
        val edited = draft.copy(
            lines = listOf(
                BackupStore.DraftLine(product.id, product.name, "قطعة", qty = 6.0, price = 78.0, unitFactor = 1.0),
                BackupStore.DraftLine(null, "صنف بلا كارت", null, qty = 2.0, price = 50.0),
            ),
            discount = 0.0,
        )
        assertEquals(568.0, edited.total, 0.001)
        assertTrue(fresh.updateInvoice(back.id, edited))
        val d2 = fresh.invoiceDetail(back.id)!!
        assertEquals("L-CR-16730", d2.number)
        assertEquals(568.0, d2.total, 0.001)
        assertEquals(2, d2.lines.size)
        assertEquals(before + 468.0, fresh.partyStatement(customer.id)!!.closing, 0.005)
        assertEquals(stockBefore - 6.0, fresh.itemsPage(0, 5, "الحمد ابيض ٥٠٠ جم").first().onHand, 0.005)

        // وبعد التعديل الملف المصدَّر بيطلع بفاتورة واحدة ببنودها الجديدة، من غير صفوف قديمة
        val out2 = File(ctx.cacheDir, "export2.json.gz")
        FileOutputStream(out2).use { fresh.exportBackup(it) }
        AndroidDb.reset(ctx)
        val again = AndroidDb.get(ctx)
        FileInputStream(out2).use { again.importBackup(it) }
        val rows = again.pageInvoices(0, 100, "L-CR-16730")
        assertEquals(1, rows.size)
        assertEquals(568.0, rows[0].total, 0.001)
        assertEquals(2, again.invoiceDetail(rows[0].id)!!.lines.size)
    }

    /**
     * **التعديل ما بيغيّرش رقم محفوظ من غير ما يقول** (قرار مينا ٣١/١٢): فاتورة إجماليها ٦,٢٤٠
     * ومجموع بنودها ٥,٧٦٩ بتفضل ٦,٢٤٠ لو البنود ما اتغيّرتش، وأول ما بند يتغيّر الإجمالي يتبع البنود.
     */
    @Test
    fun edit_keeps_stored_total_until_a_line_changes() {
        val s = store()
        val row = s.pageInvoices(0, 5, "L-CR-16709").first { it.number == "L-CR-16709" }
        val d = s.invoiceDetail(row.id)!!
        assertEquals(6240.0, d.total, 0.001)
        assertEquals(5769.0, d.linesTotal, 0.001)

        val draft = BackupStore.InvoiceDraft(
            type = d.type,
            partyId = d.partyId,
            partyName = d.partyName,
            createdAt = d.createdAt,
            lines = d.lines.map { BackupStore.DraftLine(null, it.productName, it.unit, it.qty, it.price) },
            discount = d.discount,
            extraCharges = d.extraCharges,
            paid = d.paidStored,
            notes = d.notes,
            overrideTotal = d.total,
        )
        assertTrue(s.updateInvoice(row.id, draft))
        assertEquals(6240.0, s.invoiceDetail(row.id)!!.total, 0.001)

        val changed = draft.copy(
            overrideTotal = null,
            lines = draft.lines.mapIndexed { i, l -> if (i == 0) l.copy(qty = l.qty + 1.0) else l },
        )
        assertTrue(s.updateInvoice(row.id, changed))
        assertEquals(changed.linesTotal, s.invoiceDetail(row.id)!!.total, 0.001)
        assertTrue("الإجمالي المفروض يتغيّر", Math.abs(s.invoiceDetail(row.id)!!.total - 6240.0) > 0.01)
    }

    /** **مرتجع بكاشه وفاتورته الأصلية**: الأثر = −الإجمالي + الكاش، والمرتجع بيتتبع أصله. */
    @Test
    fun return_records_cash_back_and_original_invoice() {
        val s = store()
        val customer = party(s, "اسلام سوبر ماركت الاسراء")
        val before = customer.balance
        val saleId = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = customer.id, partyName = customer.name,
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = 100.0)),
            )
        )
        val afterSale = s.partyStatement(customer.id)!!.closing
        assertEquals(before + 100.0, afterSale, 0.005)

        val returnId = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "sale_return", partyId = customer.id, partyName = customer.name,
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = 95.0)),
                refundCash = 70.0,
                refInvoiceId = saleId,
            )
        )
        val d = s.invoiceDetail(returnId)!!
        assertEquals(95.0, d.total, 0.001)
        assertEquals(70.0, d.refundCash, 0.001)
        assertEquals(saleId, d.refInvoiceId)
        // الرصيد نزل ٢٥ بس (٩٥ رجعت بضاعة و٧٠ كاش رجع)
        assertEquals(before + 75.0, s.partyStatement(customer.id)!!.closing, 0.005)
        assertEquals("L-CR-16730", s.invoiceDetail(saleId)!!.number)
    }

    /** **أكتر من طريقة دفع في فاتورة واحدة**: المدفوع = مجموع الدفعات. */
    @Test
    fun paid_parts_sum_is_the_paid_amount() {
        val s = store()
        val customer = party(s, "اسلام سوبر ماركت الاسراء")
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = customer.id, partyName = customer.name,
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = 500.0)),
                paidParts = listOf(
                    BackupStore.PaidPart("نقدي", 200.0),
                    BackupStore.PaidPart("إنستاباي", 150.0),
                ),
            )
        )
        val d = s.invoiceDetail(id)!!
        assertEquals(350.0, d.paidShown, 0.005)
        assertEquals(150.0, d.remaining!!, 0.005)
        assertEquals(2, d.paidParts.size)
        assertEquals("إنستاباي", d.paidParts[1].method)
    }

    /** **الوحدة الكبيرة**: ٢ كرتونة × ١٠ = ٢٠ قطعة على المخزون. */
    @Test
    fun big_unit_moves_stock_by_factor() {
        val s = store()
        val product = s.itemsPage(0, 5, "الاصيل تشكيلة ٢ج").first()
        val big = s.bigUnit(product.id)!!
        assertEquals("كرتونة", big.name)
        assertEquals(10.0, big.factor, 0.001)
        val stockBefore = s.itemsPage(0, 5, "الاصيل تشكيلة ٢ج").first().onHand

        val customer = party(s, "اسلام سوبر ماركت الاسراء")
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = customer.id, partyName = customer.name,
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(product.id, product.name, big.name, qty = 2.0, price = 200.0, unitFactor = big.factor)),
            )
        )
        assertEquals(stockBefore - 20.0, s.itemsPage(0, 5, "الاصيل تشكيلة ٢ج").first().onHand, 0.005)
    }

    /**
     * **التعديل من الشاشة نفسها** ما بيفصلش الفاتورة عن أصنافها ولا عن المخزون:
     * السطر بيتحمّل بمعرّف صنفه ومعامل وحدته، والحفظ بيرجّع نفس الحركة.
     */
    @Test
    fun editing_through_the_screen_keeps_item_links_and_stock() {
        val s = store()
        val customer = party(s, "اسلام سوبر ماركت الاسراء")
        val product = s.itemsPage(0, 5, "الاصيل تشكيلة ٢ج").first()
        val big = s.bigUnit(product.id)!!
        val stockBefore = s.itemsPage(0, 5, "الاصيل تشكيلة ٢ج").first().onHand
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = customer.id, partyName = customer.name,
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(product.id, product.name, big.name, qty = 2.0, price = 200.0, unitFactor = big.factor)),
                extraCharges = 50.0,
            )
        )
        assertEquals(stockBefore - 20.0, s.itemsPage(0, 5, "الاصيل تشكيلة ٢ج").first().onHand, 0.005)
        assertEquals(50.0, s.invoiceDetail(id)!!.extraCharges, 0.005)

        // الشاشة بتفتح الفاتورة وتحفظ من غير أي تغيير
        val activity = org.robolectric.Robolectric.buildActivity(
            NewInvoiceActivity::class.java,
            android.content.Intent(ctx, NewInvoiceActivity::class.java).putExtra("id", id),
        ).setup().get()
        val draft = activity.draftForTest()
        assertEquals(1, draft.lines.size)
        assertEquals(product.id, draft.lines[0].productId)
        assertEquals(10.0, draft.lines[0].unitFactor, 0.001)
        assertEquals(50.0, draft.extraCharges, 0.005)

        assertTrue(s.updateInvoice(id, draft))
        val d = s.invoiceDetail(id)!!
        assertEquals(product.id, d.lines[0].productId)
        assertEquals(10.0, d.lines[0].unitFactor, 0.001)
        assertEquals(50.0, d.extraCharges, 0.005)
        // المخزون زي ما هو (٢ كرتونة × ١٠) بعد الحفظ من غير تغيير
        assertEquals(stockBefore - 20.0, s.itemsPage(0, 5, "الاصيل تشكيلة ٢ج").first().onHand, 0.005)
    }

    /** **بيع نقدي والخانة فاضية = مدفوع بالكامل**، مش دين. */
    @Test
    fun cash_sale_with_empty_paid_is_paid_in_full() {
        val s = store()
        val activity = org.robolectric.Robolectric.buildActivity(NewInvoiceActivity::class.java).setup().get()
        activity.setTypeForTest("cash_sale")
        val draft = activity.draftForTest()
        assertTrue("النقدي الفاضي لازم يتحفظ مدفوع بالكامل", !draft.paymentRecorded)
        val id = s.saveInvoice(
            draft.copy(
                partyId = null,
                partyName = "عميل نقدي",
                lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = 300.0)),
            )
        )
        val d = s.invoiceDetail(id)!!
        assertEquals(300.0, d.paidShown, 0.005)
        assertEquals(0.0, d.remaining!!, 0.005)
    }

    /**
     * **بلوك المستند = الرصيد لحد المستند، مش رصيد الطرف النهارده** (قاعدة مينا المعتمدة):
     * فاتورة قديمة رقمها ما بيتغيّرش لما تيجي مستندات بعدها، والفرق بينها وبين الرصيد الحيّ
     * هو المستندات اللي بعدها بس. التقارير هي اللي بتقرا الرصيد الحيّ — الاتنين منفصلين في الكود.
     */
    @Test
    fun stored_block_is_the_document_balance_not_todays() {
        val s = store()
        val customer = party(s, "اسلام سوبر ماركت الاسراء")
        fun draft(price: Double) = BackupStore.InvoiceDraft(
            type = "credit_sale", partyId = customer.id, partyName = customer.name,
            createdAt = Instant.now().toString(),
            lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = price)),
        )
        val before = s.partyStatement(customer.id)!!.closing
        val first = s.saveInvoice(draft(100.0))
        val block = org.json.JSONObject(s.invoiceDetail(first)!!.balanceBlockJson!!)
        val afterFirst = s.invoiceDetail(first)!!.balanceAfter
        // الخمسة سطور بتقفل على المستند نفسه
        assertEquals(block.getDouble("previous") + block.getDouble("total"), block.getDouble("grand"), 0.005)
        assertEquals(block.getDouble("grand") - block.getDouble("paid"), block.getDouble("current"), 0.005)
        assertEquals(afterFirst, block.getDouble("current"), 0.005)
        assertEquals("السابق = رصيد الطرف قبل المستند", before + 100.0, afterFirst, 0.005)
        s.saveInvoice(draft(50.0))
        val live = s.partyStatement(customer.id)!!.closing
        val d = s.invoiceDetail(first)!!
        assertEquals("بلوك المستند ما بيتحركش مع مستند جاي بعده", afterFirst, d.balanceAfter, 0.005)
        assertEquals("الرصيد الحيّ = بلوك المستند + اللي بعده", live, d.balanceAfter + 50.0, 0.005)
    }

    /** **الملف المصدَّر بيقول عدده الحقيقي** — إضافة مستند ما تطلعش «استيراد ناقص». */
    @Test
    fun export_meta_counts_the_new_documents() {
        val s = store()
        val customer = party(s, "اسلام سوبر ماركت الاسراء")
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = customer.id, partyName = customer.name,
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = 10.0)),
            )
        )
        val out = File(ctx.cacheDir, "export3.json.gz")
        FileOutputStream(out).use { s.exportBackup(it) }
        val text = java.util.zip.GZIPInputStream(FileInputStream(out)).reader(Charsets.UTF_8).readText()
        val meta = org.json.JSONObject(text).getJSONObject("_meta")
        assertEquals(10833, meta.getJSONObject("rows_per_table").getInt("invoices"))
        assertEquals(54288, meta.getJSONObject("rows_per_table").getInt("invoice_items"))
        // والاستيراد من جديد ما بيقولش ناقص
        AndroidDb.reset(ctx)
        val fresh = AndroidDb.get(ctx)
        FileInputStream(out).use { fresh.importBackup(it) }
        assertEquals(10833, fresh.countInvoices())
    }

    /**
     * **البلوك بيسافر مع الملف ويرجع متحرك**: بعد فاتورتين على نفس العميل، تصدير واستيراد من جديد
     * لازم يرجع نفس الرقم اللي على الجهاز، والإجمالي الكلي جوه البلوك = السابق + إجمالي الفاتورة.
     */
    @Test
    fun block_travels_in_the_export_and_comes_back_moved() {
        val s = store()
        val customer = party(s, "اسلام سوبر ماركت الاسراء")
        fun draft(price: Double) = BackupStore.InvoiceDraft(
            type = "credit_sale", partyId = customer.id, partyName = customer.name,
            createdAt = Instant.now().toString(),
            lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = price)),
        )
        val first = s.saveInvoice(draft(100.0))
        s.saveInvoice(draft(50.0))
        val onDevice = s.invoiceDetail(first)!!
        val block = org.json.JSONObject(onDevice.balanceBlockJson!!)
        assertEquals(block.getDouble("previous") + block.getDouble("total"), block.getDouble("grand"), 0.005)
        assertEquals(block.getDouble("grand") - block.getDouble("paid"), block.getDouble("current"), 0.005)
        assertEquals(block.getDouble("current"), onDevice.balanceAfter, 0.005)

        val out = File(ctx.cacheDir, "export4.json.gz")
        FileOutputStream(out).use { s.exportBackup(it) }
        AndroidDb.reset(ctx)
        val fresh = AndroidDb.get(ctx)
        FileInputStream(out).use { fresh.importBackup(it) }
        val back = fresh.invoiceDetail(first)!!
        assertEquals(onDevice.balanceAfter, back.balanceAfter, 0.005)
        val backBlock = org.json.JSONObject(back.balanceBlockJson!!)
        assertEquals(block.getDouble("grand"), backBlock.getDouble("grand"), 0.005)
        assertEquals(block.getDouble("current"), backBlock.getDouble("current"), 0.005)
    }

    /** **صفر مكتوب بإيد المستخدم ≠ خانة فاضية**: النقدي الفاضي مدفوع، والمكتوب فيه ٠ دين. */
    @Test
    fun typed_zero_on_a_cash_sale_is_a_debt() {
        val s = store()
        val activity = org.robolectric.Robolectric.buildActivity(NewInvoiceActivity::class.java).setup().get()
        activity.setTypeForTest("cash_sale")
        assertTrue("الفاضي = مدفوع بالكامل", !activity.draftForTest().paymentRecorded)
        activity.setPaidForTest("0")
        assertTrue("صفر مكتوب = مادفعش", activity.draftForTest().paymentRecorded)
    }
}
