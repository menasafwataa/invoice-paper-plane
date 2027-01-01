package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **ختم الشركة على الشاشات اللي ليها جداول لوحدها** (شيكات · عهدة · زيارات · مخازن).
 *
 * المشكلة: الجداول دي بتتعمل في `ChequeStore`/`CustodyStore`/`VisitStore`/`WarehouseStore` مش في
 * `BackupStore`، فعمود `company_id` كان بيغيب عنها، والكتابة مكانتش بتحط شركة. النتيجة: الشيك أو
 * العهدة بيتحفظوا والشركة النشطة حاجة تانية، والصف يفضل «يتيم» في أول شركة.
 *
 * الحرّاس هنا:
 * ١. كل صف جديد بيتختم بالشركة النشطة وقت الحفظ.
 * ٢. صف جاي مع ملف وعنده شركة بتفضل شركته — الملف بيتحترم.
 * ٣. صف قديم (اتكتب قبل العمود) بياخد `main` مرة واحدة، ما يفضلش فاضي.
 * ٤. تبديل الشركة بعد الحفظ ما بينقلش صف من شركة لشركة.
 */
class CompanyStampTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-stamp", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        conn.createStatement().use {
            it.execute("PRAGMA journal_mode=WAL")
            it.execute("PRAGMA synchronous=NORMAL")
        }
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    private fun one(s: BackupStore, query: String, args: List<Any?> = emptyList()): String? =
        (s.dumpQuery(query, args).firstOrNull()?.firstOrNull() as? String)

    private fun customer(s: BackupStore, name: String = "عميل"): String {
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = name))
        return s.dumpQuery("SELECT id FROM parties WHERE name = ?", listOf(name)).first()[0] as String
    }

    private fun secondCompany(s: BackupStore): String {
        val (err, id) = s.addCompany(Role.OWNER, "الشركة التانية", "", "")
        assertNull(err)
        assertNull(s.setCompany(Role.OWNER, id!!))
        return id
    }

    /** كل صف بيكتب في شاشته بيطلع من الحفظ وعليه شركة الشركة النشطة. */
    @Test
    fun every_screen_stamps_the_active_company() {
        val s = bench()
        val co2 = secondCompany(s)
        val party = customer(s, "عميل الشركة التانية")

        val cheques = ChequeStore(s.sql, s)
        assertNull(cheques.save(ChequeStore.Draft(party, "عميل", 500.0, "123", "بنك", "2027-02-01")))

        val custody = CustodyStore(s.sql, s)
        s.saveMember("مندوب", "01000000000", Role.REP.key, id = "member-1")
        val member = "member-1"
        assertNull(custody.save(CustodyStore.Draft(member, CustodyStore.GIVE, 300.0)))

        val visits = VisitStore(s.sql, s)
        assertNull(visits.save(VisitStore.Draft(party, "عميل", visitedAt = "2027-01-05T10:00:00Z")))

        val warehouses = WarehouseStore(s.sql, s)
        val w1 = java.util.UUID.randomUUID().toString()
        val w2 = java.util.UUID.randomUUID().toString()
        assertNull(warehouses.saveWarehouse("الرئيسي", WarehouseStore.MAIN, null, w1))
        assertNull(warehouses.saveWarehouse("العربية", WarehouseStore.VEHICLE, null, w2))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", unit = "قطعة", salePrice = 10.0, qty = 20.0))
        val t = java.util.UUID.randomUUID().toString()
        assertNull(warehouses.requestTransfer(WarehouseStore.TransferDraft(w1, w2, item, 5.0), t))
        assertNull(warehouses.executeTransfer(t, "2027-01-06T09:00:00Z"))

        assertEquals("شيك", co2, one(s, "SELECT company_id FROM cheques LIMIT 1"))
        assertEquals("عهدة", co2, one(s, "SELECT company_id FROM rep_advances LIMIT 1"))
        assertEquals("زيارة", co2, one(s, "SELECT company_id FROM customer_visits LIMIT 1"))
        assertEquals("مخزن", co2, one(s, "SELECT company_id FROM warehouses WHERE id = ?", listOf(w1)))
        assertEquals("تحويل", co2, one(s, "SELECT company_id FROM stock_transfers LIMIT 1"))
        assertEquals("حركة مخزون", co2, one(s, "SELECT company_id FROM stock_movements LIMIT 1"))
    }

    /** صف جاي مع ملف وعليه شركة تانية بيفضل عليها — الختم ما بيقلبش شركة حد. */
    @Test
    fun a_row_from_the_file_keeps_its_own_company() {
        val s = bench()
        val co2 = secondCompany(s)
        val party = customer(s, "عميل")

        // صف شيك في الملف بيقول إنه بتاع شركة تانية
        val row = org.json.JSONObject()
            .put("id", "cheque-from-file")
            .put("customer_id", party)
            .put("customer_name", "عميل")
            .put("amount", 100.0)
            .put("due_date", "2027-02-01")
            .put("status", "pending")
            .put("created_at", "2027-01-02T10:00:00Z")
            .put("company_id", co2)
        s.sql.exec(
            "INSERT INTO chunks(tbl, seq, rows, data) VALUES('cheques', (SELECT COALESCE(MAX(seq),-1)+1 FROM chunks WHERE tbl='cheques'), 1, ?)",
            listOf(gzip(row.toString())),
        )
        // إعادة بناء الجدول من الملف (زي ما بيحصل بعد استعادة)
        s.sql.exec("DELETE FROM meta WHERE key = 'cheques_sig'")
        ChequeStore(s.sql, s).sync()

        assertEquals("شركة الملف محفوظة", co2, one(s, "SELECT company_id FROM cheques WHERE id = 'cheque-from-file'"))
    }

    /** صف قديم اتكتب قبل العمود بياخد `main` — ما يفضلش يتيم. */
    @Test
    fun an_old_row_without_a_company_gets_main() {
        val s = bench()
        val party = customer(s, "عميل")
        val cheques = ChequeStore(s.sql, s)
        assertNull(cheques.save(ChequeStore.Draft(party, "عميل", 50.0, null, null, "2027-02-01")))
        // نحاكي قاعدة قديمة: الصف اتكتب قبل ما العمود يتضاف، والعلامة مش موجودة
        s.sql.exec("UPDATE cheques SET company_id = NULL")
        s.sql.exec("DELETE FROM meta WHERE key = 'company_stamp_cheques'")

        ChequeStore(s.sql, s)  // أول فتح بعد التحديث

        assertEquals("main", one(s, "SELECT company_id FROM cheques LIMIT 1"))
    }

    /** تبديل الشركة بعد الحفظ ما بينقلش الصف. */
    @Test
    fun switching_company_does_not_move_saved_rows() {
        val s = bench()
        val party = customer(s, "عميل")
        val cheques = ChequeStore(s.sql, s)
        assertNull(cheques.save(ChequeStore.Draft(party, "عميل", 75.0, null, null, "2027-02-01")))
        assertEquals("main", one(s, "SELECT company_id FROM cheques LIMIT 1"))

        val co2 = secondCompany(s)

        assertEquals("الصف فضل على شركته", "main", one(s, "SELECT company_id FROM cheques LIMIT 1"))
        assertTrue("والشركة النشطة بقت التانية", s.companyId() == co2)
    }

    private fun gzip(text: String): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        java.util.zip.GZIPOutputStream(out, 1 shl 15).use { it.write(text.toByteArray(Charsets.UTF_8)) }
        return out.toByteArray()
    }
}
