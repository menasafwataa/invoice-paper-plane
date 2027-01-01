package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **تاريخ المستند بيتحفظ عند التعديل (#25)**.
 *
 * العيب اللي اتصلح: تعديل فاتورة قديمة كان ممكن يكتب تاريخ النهاردة عليها، فتتنقل في التقارير
 * من شهر لشهر. الاختبار ده بيثبت إن التعديل بيسيب `created_at` و`cairo_day` المخزّنين زي ما هما،
 * حتى لو الشاشة بعتت تاريخ جديد، وإن إعادة ترميز اليوم (اللي الشاشة بتعمله) بترجع نفس اليوم.
 */
class InvoiceEditKeepsDateTest {

    private fun open(name: String): BackupStore {
        val path = "/tmp/$name.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val store = BackupStore(JdbcSql(conn)) { File(path).length() }
        store.createSchema()
        return store
    }

    private fun dayOf(store: BackupStore, id: String): String =
        store.sql.query("SELECT cairo_day FROM invoices WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0) as? String ?: ""

    private fun draft(createdAt: String, pid: String?, name: String) = BackupStore.InvoiceDraft(
        type = "credit_sale",
        partyId = pid,
        partyName = name,
        createdAt = createdAt,
        lines = listOf(BackupStore.DraftLine(productId = null, productName = "صنف", unit = "قطعة", qty = 2.0, price = 100.0)),
    )

    @Test
    fun editing_keeps_the_stored_date_and_its_cairo_day() {
        val store = open("invoice-edit-date")
        val pid = store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val stored = "2026-11-05T09:30:00Z"
        val id = store.saveInvoice(draft(stored, pid, "عميل"))
        assertEquals("التاريخ المخزّن زي ما اتحفظ", stored, store.invoiceDetail(id)!!.createdAt)
        assertEquals("يوم القاهرة", "2026-11-05", dayOf(store, id))
        val number = store.invoiceDetail(id)!!.number

        // الشاشة بعتت تاريخ النهاردة (ده اللي كان بيحصل) — القاعدة لازم تسيب المخزّن
        store.updateInvoice(id, draft("2027-01-01T09:00:00Z", pid, "عميل"))

        val after = store.invoiceDetail(id)!!
        assertEquals("التعديل ما نقلش الفاتورة لتاريخ النهاردة", stored, after.createdAt)
        assertEquals("يوم القاهرة ما اتغيّرش", "2026-11-05", dayOf(store, id))
        assertEquals("نفس رقم المستند", number, after.number)
        // التقارير بتقرا من cairo_day: الفاتورة لسه في نوفمبر مش في يناير
        assertEquals("فاتورة نوفمبر", 1, count(store, "2026-11-05"))
        assertEquals("مفيش فاتورة في يناير", 0, count(store, "2027-01-01"))
    }

    /** فاتورة آخر اليوم بتوقيت UTC = أول اليوم اللي بعده في القاهرة — اليوم يتثبت على القاهرة. */
    @Test
    fun a_late_utc_invoice_keeps_its_cairo_day_after_editing() {
        val store = open("invoice-edit-date-edge")
        val id = store.saveInvoice(draft("2026-12-31T22:30:00Z", null, "نقدي"))
        assertEquals("١ يناير في القاهرة", "2027-01-01", dayOf(store, id))
        store.updateInvoice(id, draft("2027-03-03T08:00:00Z", null, "نقدي"))
        assertEquals("يوم القاهرة ما اتغيّرش", "2027-01-01", dayOf(store, id))
        assertEquals("فاتورة ١ يناير", 1, count(store, "2027-01-01"))
    }

    /** إعادة ترميز اليوم اللي الشاشة بتعمله (منتصف النهار في القاهرة) بترجع نفس اليوم دايمًا. */
    @Test
    fun the_screen_noon_encoding_round_trips_the_cairo_day() {
        val zone = java.time.ZoneId.of("Africa/Cairo")
        for (stored in listOf(
            "2026-11-05T09:30:00Z",
            "2026-12-31T22:30:00Z",
            "2027-01-01T00:10:00Z",
            "2026-03-15T21:00:00Z",
        )) {
            val day = cairoDay(stored)
            val noon = java.time.LocalDate.parse(day).atTime(12, 0).atZone(zone).toInstant().toString()
            assertEquals("اليوم بيرجع زي ما هو: $stored", day, cairoDay(noon))
        }
    }

    private fun count(store: BackupStore, day: String): Int =
        (store.sql.query("SELECT COUNT(*) FROM invoices WHERE cairo_day = ?", listOf(day))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
}
