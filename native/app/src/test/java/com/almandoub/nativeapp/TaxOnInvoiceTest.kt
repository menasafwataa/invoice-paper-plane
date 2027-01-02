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
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.time.Instant
import java.util.zip.GZIPInputStream

/**
 * **ضريبة القيمة المضافة** (قرار مينا، ١ يناير ٢٠٢٧): نسبة بتكتبها كل شركة في الإعدادات،
 * بتتحسب على إجمالي الفاتورة بعد الخصم، وبتتضاف **فوق** الإجمالي في سطر لوحده.
 *
 * اللي التستات دي بتحرسه:
 * - الحساب اليدوي بالقرش: ١٠٠٠ بخصم ١٠٠ ونسبة ١٤٪ → ضريبة ١٢٦ وإجمالي ١٠٢٦ (٩٠٠ + ١٢٦).
 * - نسبة صفر = مفيش سطر ضريبة خالص، والورق زي ما هو بالحرف.
 * - الفاتورة القديمة ما بتتغيّرش لما نسبة الشركة تتغيّر: ضريبتها محفوظة على المستند.
 * - المرتجع بيرجّع ضريبته بنسبة الفاتورة الأصلية مش بنسبة النهاردة.
 * - الربح ما بيتحركش بسبب الضريبة (الضريبة مش إيراد).
 * - التصدير والاستيراد بيرجّعوا النسبة ومبلغ الضريبة زي ما هما.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class TaxOnInvoiceTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    private fun customer(s: BackupStore, name: String): BackupStore.PartyRow {
        val id = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = name))
        return s.partiesPage(0, 50, "customer", name).first { it.id == id }
    }

    private fun draft(
        c: BackupStore.PartyRow,
        price: Double,
        discount: Double = 0.0,
        rate: Double = 0.0,
        type: String = "credit_sale",
        cost: Double? = null,
        refInvoice: String? = null,
    ) = BackupStore.InvoiceDraft(
        type = type,
        partyId = c.id,
        partyName = c.name,
        createdAt = Instant.now().toString(),
        lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = price, unitCost = cost)),
        discount = discount,
        taxRate = rate,
        refInvoiceId = refInvoice,
    )

    private fun gunzip(bytes: ByteArray): String =
        GZIPInputStream(ByteArrayInputStream(bytes)).reader(Charsets.UTF_8).readText()

    /** ١٠٠٠ بخصم ١٠٠ ونسبة ١٤٪ → ضريبة ١٢٦، إجمالي ١٠٢٦، وسطر ضريبة على الورق. */
    @Test
    fun tax_is_computed_on_the_invoice_after_discount_and_added_on_top() {
        val s = store()
        s.setTaxRate(14.0)
        assertEquals("النسبة اللي اتكتبت هي اللي تتقرا", 14.0, s.taxRate(), 0.0001)
        val c = customer(s, "عميل الضريبة")
        val d = s.invoiceDetail(s.saveInvoice(draft(c, 1000.0, discount = 100.0, rate = s.taxRate())))!!

        assertEquals("الضريبة = ١٤٪ من ٩٠٠", 126.0, d.taxAmount, 0.005)
        assertEquals("الإجمالي = ٩٠٠ + ١٢٦", 1026.0, d.total, 0.005)
        assertEquals("الإجمالي قبل الضريبة", 900.0, d.goodsTotal, 0.005)
        assertEquals("النسبة محفوظة على المستند", 14.0, d.taxRate, 0.005)
        // الحساب بيمشي على الإجمالي اللي فيه الضريبة
        assertEquals("رصيد العميل = إجمالي الفاتورة", 1026.0, s.partiesPage(0, 10, "customer", "عميل الضريبة").first().balance, 0.005)

        // **قرار مينا ٢ يناير ٢٠٢٧: «الاجمالي شامل الضريبة»** — الخمسة سطور بقت: الحساب السابق ·
        // اجمالي الفاتورة (شامل الضريبة) · الاجمالي (سابق + فاتورة) · المدفوع · الحساب الحالي.
        // سطر الضريبة المنفصل اتشال (قرار ١ يناير) لأن الرقم اللي على الشاشة كان مش موجود على
        // الورق خالص. الرقم المحسوب نفسه ما اتغيّرش: ١٠٢٦.
        val lines = Paper.accountLines(d)
        assertEquals("خمسة سطور بالحرف", 5, lines.size)
        assertTrue(
            "اجمالي الفاتورة شامل الضريبة",
            lines.any { it.label.startsWith("اجمالي الفاتورة") && it.value.startsWith("1,026.00") },
        )
        assertTrue("الاجمالي = سابق + الفاتورة", lines.any { it.label.startsWith("الاجمالي") && it.value.startsWith("1,026.00") })
        assertFalse("مفيش سطر ضريبة منفصل", lines.any { it.label == "ضريبة القيمة المضافة" })
        assertFalse(Paper.shareText(d, Paper.Ctx("محل")).contains("ضريبة القيمة المضافة"))
    }

    /** نسبة صفر (الافتراضي): مفيش سطر ضريبة خالص، والإجمالي زي ما هو بالحرف. */
    @Test
    fun zero_rate_shows_no_tax_line_and_keeps_the_total_as_it_was() {
        val s = store()
        assertEquals("الافتراضي مطفية", 0.0, s.taxRate(), 0.0001)
        val c = customer(s, "عميل نسبة صفر")
        val d = s.invoiceDetail(s.saveInvoice(draft(c, 1000.0, discount = 100.0, rate = s.taxRate())))!!

        assertEquals(0.0, d.taxAmount, 0.005)
        assertEquals("الإجمالي ٩٠٠ زي الأول", 900.0, d.total, 0.005)
        val lines = Paper.accountLines(d)
        assertEquals("خمسة سطور بالحرف، مفيش سادس", 5, lines.size)
        assertFalse("مفيش أي سطر ضريبة", lines.any { it.label.contains("ضريبة") })
        assertFalse(Paper.shareText(d, Paper.Ctx("محل")).contains("ضريبة القيمة المضافة"))
        assertFalse(Paper.printHtml(d, Paper.Ctx("محل")).contains("ضريبة القيمة المضافة"))
        assertFalse(Paper.thermalHtml(d, Paper.Ctx("محل")).contains("ضريبة القيمة المضافة"))
    }

    /** تغيير النسبة بعد الحفظ ما بيلمسش فاتورة قديمة — لا مبلغها ولا إجماليها ولا نسبتها. */
    @Test
    fun changing_the_company_rate_leaves_saved_invoices_alone() {
        val s = store()
        s.setTaxRate(14.0)
        val c = customer(s, "عميل التغيير")
        val oldId = s.saveInvoice(draft(c, 1000.0, discount = 100.0, rate = s.taxRate()))
        s.setTaxRate(10.0)

        val old = s.invoiceDetail(oldId)!!
        assertEquals("ضريبة الفاتورة القديمة زي ما هي", 126.0, old.taxAmount, 0.005)
        assertEquals("إجماليها زي ما هو", 1026.0, old.total, 0.005)
        assertEquals("نسبتها المحفوظة ١٤", 14.0, old.taxRate, 0.005)

        val fresh = s.invoiceDetail(s.saveInvoice(draft(c, 1000.0, discount = 100.0, rate = s.taxRate())))!!
        assertEquals("الجديدة على ١٠٪", 90.0, fresh.taxAmount, 0.005)
        assertEquals(990.0, fresh.total, 0.005)

        // تعديل الفاتورة القديمة بلا لمس البنود بيرجّع نفس الإجمالي ونفس الضريبة
        s.updateInvoice(
            oldId,
            BackupStore.InvoiceDraft(
                type = old.type,
                partyId = old.partyId,
                partyName = old.partyName,
                createdAt = old.createdAt,
                lines = old.lines.map {
                    BackupStore.DraftLine(it.productId, it.productName, it.unit, it.qty, it.price, it.unitFactor)
                },
                discount = old.discount,
                overrideTotal = old.total,
                overrideTax = old.taxAmount,
                taxRate = old.taxRate,
            ),
        )
        val after = s.invoiceDetail(oldId)!!
        assertEquals("التعديل ما غيّرش الضريبة", 126.0, after.taxAmount, 0.005)
        assertEquals("التعديل ما غيّرش الإجمالي", 1026.0, after.total, 0.005)
    }

    /** المرتجع بيرجّع ضريبته بنسبة الفاتورة الأصلية، مش بنسبة الشركة النهاردة. */
    @Test
    fun a_partial_return_reverses_tax_at_the_original_rate() {
        val s = store()
        s.setTaxRate(14.0)
        val c = customer(s, "عميل المرتجع")
        val invId = s.saveInvoice(draft(c, 1000.0, rate = s.taxRate()))
        assertEquals(1140.0, s.invoiceDetail(invId)!!.total, 0.005)

        s.setTaxRate(5.0) // الشركة غيّرت النسبة بعد الفاتورة
        val retId = s.saveInvoice(
            draft(c, 500.0, rate = s.invoiceTaxRate(invId), type = "sale_return", refInvoice = invId),
        )
        val ret = s.invoiceDetail(retId)!!
        assertEquals("نسبة المرتجع من فاتورته", 14.0, ret.taxRate, 0.005)
        assertEquals("ضريبة المرتجع ٧٠", 70.0, ret.taxAmount, 0.005)
        assertEquals("إجمالي المرتجع ٥٧٠", 570.0, ret.total, 0.005)
        assertEquals(
            "رصيد العميل بعد المرتجع",
            570.0,
            s.partiesPage(0, 10, "customer", "عميل المرتجع").first().balance,
            0.005,
        )
        // كشف الحساب فيه سطر ضريبة بمجموع المستندات
        val st = s.partyStatement(c.id)!!
        // **ضريبة المرتجع بتتطرح** (قرار مينا: «البيع والهدف = الصافي بعد المرتجعات») — عيب ٤٧.
        // الرقم القديم هنا كان ٢١٠ (١٤٠ + ٧٠) لأنه كان بيجمع ضريبة المرتجع؛ ما ترجّعوش.
        assertEquals("ضريبة الكشف = ١٤٠ − ٧٠", 70.0, st.taxTotal, 0.005)
        assertTrue(Paper.statementHtml(st, Paper.Ctx("محل")).contains("ضريبة القيمة المضافة"))
    }

    /** الضريبة مش إيراد: نفس البنود بنسبة صفر وبنسبة ١٤ بتدّي نفس الربح بالقرش. */
    @Test
    fun profit_does_not_move_because_of_tax() {
        val s = store()
        val c = customer(s, "عميل الربح")
        s.setTaxRate(0.0)
        s.saveInvoice(draft(c, 500.0, cost = 100.0, rate = 0.0))
        val withoutTax = s.itemProfitReport("2000-01-01", "2100-01-01").profitTotal
        s.setTaxRate(14.0)
        s.saveInvoice(draft(c, 500.0, cost = 100.0, rate = 14.0))
        val withTax = s.itemProfitReport("2000-01-01", "2100-01-01").profitTotal

        assertEquals("ربح فاتورة بدون ضريبة", 400.0, withoutTax, 0.005)
        // **٧٣٠ مش ٨٠٠**: فرق الـ٧٠ هو ضريبة المرتجع اللي بقت بتتطرح (عيب ٤٧). ما ترجّعوش.
        assertEquals("الربح التاني زاد ٣٣٠ — الضريبة ما دخلتش والمرتجع اتطرح", 730.0, withTax, 0.005)
        // **٧٣٠ مش ٨٠٠** هنا كمان — نفس سبب السطر اللي فوق (ضريبة المرتجع بتتطرح).
        assertEquals("ومسار المستند كمان", 730.0, s.invoiceProfitTotal("2000-01-01", "2100-01-01"), 0.005)
    }

    /** ضريبة المشتريات: محفوظة على المستند زي البيع، وبتظهر في تقرير المشتريات صافية. */
    @Test
    fun purchase_tax_is_stored_on_the_document_and_shown_in_the_purchases_report() {
        val s = store()
        s.setTaxRate(14.0)
        val supId = s.saveParty(BackupStore.PartyDraft(kind = "supplier", name = "مورد الضريبة"))
        val sup = s.partiesPage(0, 10, "supplier", "مورد الضريبة").first { it.id == supId }

        val buyId = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "purchase",
                partyId = sup.id,
                partyName = sup.name,
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = 1000.0)),
                taxRate = s.taxRate(),
            ),
        )
        val buy = s.invoiceDetail(buyId)!!
        assertEquals("ضريبة الشراء = ١٤٠", 140.0, buy.taxAmount, 0.005)
        assertEquals("إجمالي الشراء = ١١٤٠", 1140.0, buy.total, 0.005)
        assertEquals("رصيد المورد = إجمالي الفاتورة", 1140.0, s.partiesPage(0, 10, "supplier", "مورد الضريبة").first().balance, 0.005)

        val retId = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "purchase_return",
                partyId = sup.id,
                partyName = sup.name,
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(null, "بضاعة", null, qty = 1.0, price = 400.0)),
                taxRate = s.invoiceTaxRate(buyId),
                refInvoiceId = buyId,
            ),
        )
        assertEquals("مرتجع الشراء بيرجّع ضريبته", 56.0, s.invoiceDetail(retId)!!.taxAmount, 0.005)

        val t = s.totals("2000-01-01", "2100-01-01")
        assertEquals("سطر ضريبة مشتريات = ١٤٠ − ٥٦", 84.0, t.taxPurchases, 0.005)
        assertEquals("المشتريات جواها الضريبة", 1140.0, t.purchases, 0.005)
        assertEquals("مفيش ضريبة بيع في الفترة", 0.0, t.tax, 0.005)
    }

    /** تصدير ثم استيراد: النسبة والإعدادات ومبلغ الضريبة على كل مستند بيلفوا زي ما هما. */
    @Test
    fun backup_round_trip_keeps_the_rate_and_the_tax() {
        val a = store()
        a.setTaxRate(14.5)
        val c = customer(a, "عميل النسخة")
        val id = a.saveInvoice(draft(c, 1000.0, discount = 100.0, rate = a.taxRate()))
        val before = a.invoiceDetail(id)!!
        assertEquals("١٤٫٥٪ من ٩٠٠", 130.5, before.taxAmount, 0.005)

        val out = ByteArrayOutputStream()
        a.exportBackup(out)
        val raw = gunzip(out.toByteArray())
        assertTrue("مبلغ الضريبة على صف المستند", raw.contains("\"tax_amount\""))
        assertTrue("النسبة على صف المستند", raw.contains("\"tax_rate\""))
        assertTrue("الإعدادات في الملف", raw.contains("\"settings\""))

        val b = store()
        b.importBackup(ByteArrayInputStream(out.toByteArray()))
        assertEquals("النسبة رجعت", 14.5, b.taxRate(), 0.0001)
        val after = b.invoiceDetail(id)!!
        assertEquals("الضريبة بالقرش", before.taxAmount, after.taxAmount, 0.005)
        assertEquals("الإجمالي بالقرش", before.total, after.total, 0.005)
        assertEquals("رصيد العميل", 1030.5, b.partiesPage(0, 10, "customer", "عميل النسخة").first().balance, 0.005)

        val again = ByteArrayOutputStream()
        b.exportBackup(again)
        assertTrue("التصدير التاني مش بيصفّر النسبة", gunzip(again.toByteArray()).contains("14.5"))
    }
}
