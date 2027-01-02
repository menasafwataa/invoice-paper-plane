package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/** **حارس أعمار الديون المشتقة**: ناتج التقرير من `party_day` لازم يطابق ناتج الحساب الخام بالحرف. */
class AgingDerivedTest {

    private val grant: PaidEntitlement =
        PaidEntitlement.grant(PaidFeature.AGING, Entitlement.Paid("2100-01-01", "test", 9))!!

    private fun temp(): BackupStore {
        Class.forName("org.sqlite.JDBC")
        val p = File.createTempFile("aging-", ".db").path
        val s = BackupStore(JdbcSql(DriverManager.getConnection("jdbc:sqlite:$p"))) { File(p).length() }
        s.createSchema(); s.markSchemaReady(); s.ensureAdditions()
        return s
    }

    /** الملخص بالترتيب (أرقام)، والصفوف **مرتبة** — الترتيب عند تساوي الإجمالي مش رقم. */
    private fun snapshot(s: BackupStore, today: String): String {
        val sheet = Reports.aging(s, "1900-01-01", "9999-12-31", today, grant = grant)
        val sb = StringBuilder()
        for (l in sheet.summary) sb.append("S|").append(l.label).append('|').append(l.value).append('\n')
        val rows = ArrayList<String>()
        for (b in sheet.blocks) for (r in b.rows) rows.add(r.joinToString("|"))
        for (r in rows.sorted()) sb.append("R|").append(r).append('\n')
        return sb.toString()
    }

    private fun same(s: BackupStore, tag: String, today: String = "2027-01-01") {
        assertTrue("الجدول لازم يبقى جاهز", s.partyDayReady())
        val derived = snapshot(s, today)
        s.invalidatePartyDay()
        val raw = snapshot(s, today)
        assertEquals("$tag: ناتج أعمار الديون لازم يطابق الحساب الخام", raw, derived)
        s.rebuildPartyDay()
    }

    /**
     * **الطرف لازم يكون موجود قبل السند** (٢ يناير ٢٠٢٧): `saveVoucher` بقت ترفض سند على طرف
     * مش مسجل — ده اللي بيمنع سند يتيم بفلوس من غير رصيد حد. التستات بقت تعمل الأطراف الأول.
     */
    private fun createPartyFor(store: BackupStore, id: String, kind: String = "customer") {
        store.saveParty(BackupStore.PartyDraft(kind = kind, name = "طرف $id"), id)
    }

    private fun line(pid: String, qty: Double = 2.0, price: Double = 50.0, cost: Double = 25.0) =
        BackupStore.DraftLine(pid, "صنف $pid", "علبة", qty, price, 1.0, unitCost = cost)

    @Test
    fun derivedMatchesRaw_throughEveryMutation() {
        val s = temp()
        s.rebuildPartyDay()
        same(s, "بعد البناء")

        val saleId = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = "c1", partyName = "عميل 1",
                createdAt = "2026-12-01T10:00:00Z", lines = listOf(line("p1")), paid = 0.0, paymentRecorded = false,
            ),
        )
        same(s, "بعد فاتورة آجلة")

        val cashId = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale", partyId = "c2", partyName = "عميل 2",
                createdAt = "2026-12-02T10:00:00Z", lines = listOf(line("p1", 1.0)), paid = 10.0, paymentRecorded = true,
            ),
        )
        same(s, "بعد فاتورة نقدية")

        val buyId = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "purchase", partyId = "s1", partyName = "مورد 1",
                createdAt = "2026-12-03T10:00:00Z", lines = listOf(line("p1", 4.0, 40.0, 40.0)), paid = 0.0, paymentRecorded = false,
            ),
        )
        same(s, "بعد فاتورة شراء")

        val retId = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "sale_return", partyId = "c1", partyName = "عميل 1",
                createdAt = "2026-12-04T10:00:00Z", lines = listOf(line("p1", 1.0)), paid = 0.0,
                paymentRecorded = false, refundCash = 0.0, refInvoiceId = saleId,
            ),
        )
        same(s, "بعد مرتجع")

        createPartyFor(s, "c1")
        s.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = "c1", amount = 20.0, method = "cash",
                direction = "in", createdAt = "2026-12-05T10:00:00Z",
            ),
        )
        same(s, "بعد سند قبض")

        s.updateInvoice(
            saleId,
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = "c1", partyName = "عميل 1",
                createdAt = "2026-12-01T10:00:00Z", lines = listOf(line("p1", 7.0)), paid = 0.0, paymentRecorded = false,
            ),
        )
        same(s, "بعد تعديل الفاتورة")

        s.deleteInvoice(retId)
        same(s, "بعد حذف المرتجع")
        s.deleteInvoice(cashId)
        same(s, "بعد حذف فاتورة نقدية")
        s.deleteInvoice(buyId)
        same(s, "بعد حذف فاتورة الشراء")

        // يوم مختلف بيغيّر الشرائح — لازم يفضل مطابق
        same(s, "بيوم حساب مختلف", today = "2026-12-20")
    }

    @Test
    fun derivedMatchesRaw_onRealData() {
        val path = System.getenv("ALMANDOUB_REAL_DB") ?: "/tmp/audit/audit.db"
        assumeTrue("قاعدة مينا الحقيقية مش موجودة", File(path).exists())
        val s = BackupStore(JdbcSql(DriverManager.getConnection("jdbc:sqlite:$path"))) { File(path).length() }
        s.rebuildPartyDay()
        same(s, "بيانات مينا الحقيقية", today = "2027-01-01")
    }
}
