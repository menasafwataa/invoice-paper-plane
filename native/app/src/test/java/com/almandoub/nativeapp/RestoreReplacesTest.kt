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
 * **الاستعادة بتستبدل، مش بتضيف.** استرجع نفس الملف مرتين ورا بعض: العدد لازم يفضل زي ما هو.
 * وبعد الاستعادة: بنود الفاتورة موجودة (مش «البنود مش على الجهاز»).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class RestoreReplacesTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()
    private val backup = RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")

    @Test
    fun restoring_twice_keeps_the_same_counts() {
        AndroidDb.reset(ctx)
        var s = AndroidDb.get(ctx)
        FileInputStream(backup).use { s.importBackup(it) }
        val inv1 = s.countInvoices()
        val lines1 = s.invoiceDetail(s.pageInvoices(0, 1, null).first().id)!!.lines.size
        val parties1 = s.countParties("customer") + s.countParties("supplier")

        // استعادة تانية على نفس القاعدة (نفس المسار اللي بيستخدمه زرار الاستعادة)
        s = AndroidDb.get(ctx)
        FileInputStream(backup).use { s.importBackup(it) }
        val inv2 = s.countInvoices()
        val lines2 = s.invoiceDetail(s.pageInvoices(0, 1, null).first().id)!!.lines.size
        val parties2 = s.countParties("customer") + s.countParties("supplier")

        println("== استعادة مرتين: فواتير $inv1 ← $inv2 · أطراف $parties1 ← $parties2 · بنود أول فاتورة $lines1 ← $lines2")
        assertEquals("الاستعادة ضاعفت الفواتير", inv1, inv2)
        assertEquals("الاستعادة ضاعفت الأطراف", parties1, parties2)
        assertEquals("البنود اتغيرت بعد الاستعادة التانية", lines1, lines2)
    }

    @Test
    fun invoice_lines_are_there_after_restore() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(backup).use { s.importBackup(it) }
        var withLines = 0
        var checked = 0
        for (row in s.pageInvoices(0, 60, null)) {
            val d = s.invoiceDetail(row.id) ?: continue
            checked++
            if (d.lines.isNotEmpty()) withLines++
        }
        println("== بعد الاستعادة: فواتير مفتوحة $checked · فيها بنود $withLines")
        assertTrue("أول ٦٠ فاتورة مفيش فيهم بنود خالص", withLines > 0)
    }

    /**
     * **نفس الرقم في الشاشتين** — قايمة العملاء وكشف الحساب بيقروا نفس العمود
     * (`parties.balance`) اللي بيتحسب مرة واحدة في `computeDerived`. التست بيطبع الرقمين
     * لـ٣ أطراف من بيانات مينا.
     */
    @Test
    fun list_and_statement_show_the_same_number() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(backup).use { s.importBackup(it) }
        val all = s.partiesPage(0, 100000, "customer", null) + s.partiesPage(0, 100000, "supplier", null)
        val names = listOf("شنودة ادور", "مختار انور نجع شلبي", "محمد درويش")
        var checked = 0
        val bad = ArrayList<String>()
        for (name in names) {
            val p = all.firstOrNull { it.name == name } ?: continue
            val st = s.partyStatement(p.id) ?: continue
            checked++
            val rowsSum = Money.round2(st.opening + st.rows.sumOf { it.effect })
            println("== $name: القايمة ${Paper.money(p.balance)} · الكشف الختامي ${Paper.money(st.closing)} · مجموع السطور ${Paper.money(rowsSum)}")
            if (Math.abs(p.balance - st.closing) >= 0.005) bad.add("$name: القايمة ${p.balance} · الكشف ${st.closing}")
            if (Math.abs(rowsSum - st.closing) >= 0.005) bad.add("$name: السطور $rowsSum · الختامي ${st.closing}")
        }
        assertEquals("مفيش ولا طرف من التلاتة اتلاقى", 3, checked)
        assertEquals(emptyList<String>(), bad)
    }

    /** أول فاتورة على قاعدة فاضية = 00001 (مش 00002) — رقم بلا بادئة من عدّاد واحد لكل الأنواع (قرار مينا ١ يناير ٢٠٢٧). */
    @Test
    fun first_invoice_is_number_one() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف تجربة", salePrice = 10.0))
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale",
                partyId = null,
                partyName = "نقدي",
                createdAt = "2026-12-31T12:00:00Z",
                lines = listOf(BackupStore.DraftLine(item, "صنف تجربة", null, 1.0, 10.0)),
                paid = 10.0,
            ),
        )
        val number = s.invoiceNumber(id)
        println("== أول فاتورة على قاعدة فاضية: $number")
        assertEquals("00001", number)
    }

    /** حذف فاتورة عليها مرتجع مرفوض — مفيش رقم سالب. */
    @Test
    fun deleting_an_invoice_with_a_linked_return_is_refused() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف تجربة", salePrice = 10.0))
        val sale = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = null, partyName = "نقدي",
                createdAt = "2026-12-31T12:00:00Z",
                lines = listOf(BackupStore.DraftLine(item, "صنف تجربة", null, 2.0, 10.0)),
                paid = 0.0,
            ),
        )
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "sale_return", partyId = null, partyName = "نقدي",
                createdAt = "2026-12-31T12:10:00Z",
                lines = listOf(BackupStore.DraftLine(item, "صنف تجربة", null, 1.0, 10.0)),
                paid = 0.0, refInvoiceId = sale,
            ),
        )
        val err = s.deleteInvoice(sale)
        println("== حذف فاتورة عليها مرتجع: $err")
        assertTrue("الحذف عدّى وساب مرتجع معلّق", err != null)
        assertEquals("الفاتورة اتشالت فعلًا", 2, s.countInvoices())
    }
}
