package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.sql.DriverManager

/**
 * **خصم السطر — تكافؤ إلزامي.**
 *
 * ١) نفس الفاتورة بالطريقة القديمة (من غير خصم سطر) وبالطريقة الجديدة (خصم سطر = صفر)
 *    لازم تطلع **نفس الرقم بالقرش**. الحساب القديم مكتوب هنا بالحرف: `round2(كمية × سعر)` لكل سطر،
 *    مجموعهم = الإجمالي الفرعي، ناقص خصم الفاتورة، زائد الإضافات.
 *
 * ٢) خصم سطر ١٠٪ + خصم فاتورة ٥٪ + ضريبة ١٤٪ — الحساب اليدوي مكتوب في التعليق جنب الاختبار:
 *    سطر أ: ١٠ × ١٠٠ = ١٠٠٠، خصم ١٠٪ = ١٠٠ ⇒ **٩٠٠**
 *    سطر ب: ٢ × ١٥٠ = ٣٠٠، خصم مبلغ ٥٠ ⇒ **٢٥٠**
 *    الإجمالي الفرعي = ١١٥٠
 *    خصم الفاتورة ٥٪ = **٥٧٫٥٠** ⇒ ١٠٩٢٫٥٠
 *    الضريبة ١٤٪ على الناتج = ١٠٩٢٫٥٠ × ٠٫١٤ = **١٥٢٫٩٥** ⇒ **١٢٤٥٫٤٥**
 *    (البرنامج الحالي شال سطر الضريبة من الفواتير بقرار مينا ١٩ ديسمبر، فالإجمالي المحفوظ = ١٠٩٢٫٥٠،
 *    والضريبة بتتحسب للربح بس — الاختبار بيتأكد من الرقمين.)
 *
 * ٣) التصدير والاستيراد بيرجّعوا خصم السطر، وتعديل الفاتورة ما بيضيّعوش.
 */
class LineDiscountTest {

    private fun openStore(path: String): BackupStore {
        Class.forName("org.sqlite.JDBC")
        File(path).delete()
        File("$path-wal").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        conn.createStatement().use { st ->
            st.execute("PRAGMA journal_mode=WAL")
            st.execute("PRAGMA synchronous=NORMAL")
        }
        val store = BackupStore(JdbcSql(conn)) { File(path).length() }
        store.createSchema()
        store.ensureAdditions()
        return store
    }

    private fun line(name: String, qty: Double, price: Double, kind: String? = null, value: Double = 0.0) =
        BackupStore.DraftLine(
            productId = null, productName = name, unit = "قطعة",
            qty = qty, price = price, discountKind = kind, discountValue = value,
        )

    /** **الاختبار ١**: خصم سطر = صفر ⇒ نفس رقم الطريقة القديمة بالقرش. */
    @Test
    fun a_line_with_no_discount_gives_exactly_the_old_number() {
        val s = openStore("/tmp/ld-parity.db")
        val pid = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "تاجر"))
        val lines = listOf(line("أ", 3.0, 33.33), line("ب", 7.0, 12.5), line("ج", 19.0, 53.91))
        val draft = BackupStore.InvoiceDraft(
            type = "credit_sale", partyId = pid, partyName = "تاجر", createdAt = "2026-12-30T10:00:00Z",
            lines = lines, discount = 10.0, extraCharges = 5.0,
        )
        // الطريقة القديمة بالحرف: round2(qty × price) لكل سطر، وبعدين المجموع.
        val oldWay = Money.round2(lines.sumOf { Money.round2(it.qty * it.price) })
        assertEquals("الإجمالي الفرعي زي القديم بالقرش", oldWay, draft.subtotal, 0.0)
        assertEquals(oldWay - 10.0 + 5.0, draft.total, 0.0)

        val id = s.saveInvoice(draft)
        val detail = s.invoiceDetail(id)!!
        assertEquals(oldWay, detail.subtotal, 0.0)
        assertEquals(Money.round2(oldWay - 10.0 + 5.0), detail.total, 0.0)
        assertEquals(0.0, detail.lines.sumOf { it.discountAmount }, 0.0)
        // كل بند إجماليه = كمية × سعر زي الأول
        for ((i, l) in detail.lines.withIndex()) {
            assertEquals(Money.round2(lines[i].qty * lines[i].price), l.total, 0.0)
        }
    }

    /** **الاختبار ٢**: ١٠٪ سطر + ٥٪ فاتورة + ١٤٪ ضريبة — الحساب اليدوي اللي في رأس الملف. */
    @Test
    fun line_discount_then_invoice_discount_then_tax() {
        val s = openStore("/tmp/ld-order.db")
        val pid = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "تاجر"))
        val draft = BackupStore.InvoiceDraft(
            type = "credit_sale", partyId = pid, partyName = "تاجر", createdAt = "2026-12-30T10:00:00Z",
            lines = listOf(
                line("أ", 10.0, 100.0, "percent", 10.0),
                line("ب", 2.0, 150.0, "amount", 50.0),
            ),
            // خصم الفاتورة ٥٪ من ١١٥٠ = ٥٧٫٥٠
            discount = 57.5,
        )
        assertEquals(900.0, draft.lines[0].netTotal, 0.0)
        assertEquals(250.0, draft.lines[1].netTotal, 0.0)
        assertEquals(1150.0, draft.subtotal, 0.0)
        assertEquals(1092.5, draft.total, 0.0)
        // الضريبة ١٤٪ على الناتج (بعد خصم السطر وخصم الفاتورة)
        assertEquals(152.95, Money.round2(draft.total * 0.14), 0.0)
        assertEquals(1245.45, Money.round2(draft.total + draft.total * 0.14), 0.0)

        val id = s.saveInvoice(draft)
        val d = s.invoiceDetail(id)!!
        assertEquals(1092.5, d.total, 0.0)
        assertEquals(900.0, d.lines[0].total, 0.0)
        assertEquals(100.0, d.lines[0].discountAmount, 0.0)
        assertEquals("percent", d.lines[0].discountKind)
        assertEquals(250.0, d.lines[1].total, 0.0)
        assertEquals(50.0, d.lines[1].discountAmount, 0.0)
    }

    /** **الاختبار ٣**: تصدير/استيراد + تعديل فاتورة ما بيضيّعوش خصم السطر. */
    @Test
    fun the_discount_survives_export_import_and_editing() {
        val s = openStore("/tmp/ld-roundtrip.db")
        val pid = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "تاجر"))
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = pid, partyName = "تاجر", createdAt = "2026-12-30T10:00:00Z",
                lines = listOf(line("أ", 10.0, 100.0, "percent", 10.0)),
            )
        )
        // تعديل الفاتورة بنفس البنود: الخصم يفضل عليها
        val before = s.invoiceDetail(id)!!
        s.updateInvoice(
            id,
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = pid, partyName = "تاجر", createdAt = before.createdAt,
                lines = listOf(line("أ", 10.0, 100.0, "percent", 10.0)),
            ),
        )
        assertEquals(900.0, s.invoiceDetail(id)!!.total, 0.0)

        val out = ByteArrayOutputStream()
        s.exportBackup(out)
        val other = openStore("/tmp/ld-roundtrip-b.db")
        other.importBackup(ByteArrayInputStream(out.toByteArray()))
        val back = other.invoiceDetail(id)!!
        assertEquals(900.0, back.total, 0.0)
        assertEquals(100.0, back.lines[0].discountAmount, 0.0)
        assertEquals("percent", back.lines[0].discountKind)
    }

    /** الخصم ما يزيدش عن إجمالي السطر، والنسبة فوق ١٠٠ بتتقص عند ١٠٠. */
    @Test
    fun the_discount_never_exceeds_the_line() {
        val s = openStore("/tmp/ld-clamp.db")
        val pid = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "تاجر"))
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale", partyId = pid, partyName = "تاجر", createdAt = "2026-12-30T10:00:00Z",
                lines = listOf(
                    line("أ", 1.0, 100.0, "amount", 400.0),
                    line("ب", 1.0, 100.0, "percent", 250.0),
                ),
                paid = 0.0,
            )
        )
        val d = s.invoiceDetail(id)!!
        assertEquals(0.0, d.lines[0].total, 0.0)
        assertEquals(0.0, d.lines[1].total, 0.0)
        assertEquals(0.0, d.total, 0.0)
    }
}
