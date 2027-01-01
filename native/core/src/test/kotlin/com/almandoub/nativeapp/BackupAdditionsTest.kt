package com.almandoub.nativeapp

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/** نفس واجهة `Sql` على JDBC — عشان `BackupStore` يتجرّب على الـJVM بنفس كود التليفون. */
private class JdbcSql(private val conn: Connection) : Sql {
    override fun exec(sql: String, args: List<Any?>) {
        if (args.isEmpty()) {
            conn.createStatement().use { it.execute(sql) }
        } else {
            conn.prepareStatement(sql).use { ps ->
                args.forEachIndexed { i, v -> ps.setObject(i + 1, v) }
                ps.executeUpdate()
            }
        }
    }

    override fun query(sql: String, args: List<Any?>): List<List<Any?>> =
        conn.prepareStatement(sql).use { ps ->
            args.forEachIndexed { i, v -> ps.setObject(i + 1, v) }
            ps.executeQuery().use { rs ->
                val out = ArrayList<List<Any?>>()
                val cols = rs.metaData.columnCount
                while (rs.next()) {
                    val row = ArrayList<Any?>(cols)
                    for (c in 1..cols) row.add(rs.getObject(c))
                    out.add(row)
                }
                out
            }
        }

    override fun <T> transaction(block: () -> T): T {
        val old = conn.autoCommit
        conn.autoCommit = false
        try {
            val r = block()
            conn.commit()
            return r
        } catch (e: Throwable) {
            conn.rollback()
            throw e
        } finally {
            conn.autoCommit = old
        }
    }
}

/**
 * **قاعدة البيانات**: الرقم البديل للصنف، عمولة المندوب المتجمّدة، النسخة الاحتياطية،
 * والإضافة على قاعدة قديمة من غير فقدان بيانات.
 */
class BackupAdditionsTest {

    private var counter = 0

    private fun store(): BackupStore {
        // سائق SQLite بيتسجّل بالاسم — بعض بيئات التشغيل ما بتلاقيهوش لوحده.
        Class.forName("org.sqlite.JDBC")
        val path = File.createTempFile("almandoub-test-" + (counter++), ".db").path
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val store = BackupStore(JdbcSql(conn))
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    private fun invoice(
        type: String = "credit_sale",
        total: Double = 0.0,
        lines: List<BackupStore.DraftLine> = emptyList(),
        repId: String? = null,
        repName: String? = null,
        rate: Double = 0.0,
        fixed: Double = 0.0,
    ): BackupStore.InvoiceDraft = BackupStore.InvoiceDraft(
        type = type,
        partyId = null,
        partyName = "",
        createdAt = "2026-12-28T10:00:00+02:00",
        lines = lines,
        paid = if (type == "cash_sale") total else 0.0,
        paymentRecorded = true,
        overrideTotal = total,
        repId = repId,
        repName = repName,
        commissionRate = rate,
        commissionFixed = fixed,
    )

    // ————————————————————— الرقم البديل —————————————————————

    @Test
    fun altCodeIsSavedAndFoundBySearch() {
        val db = store()
        val id = db.saveItem(BackupStore.ItemDraft(name = "شاي العروسة", code = "A-1", altCode = "ب-99", salePrice = 100.0))
        val detail = db.itemDetail(id)!!
        assertEquals("A-1", detail.code)
        assertEquals("ب-99", detail.altCode)
        // البحث بالكود والبديل
        assertEquals(1, db.itemsPage(0, 10, "A-1").size)
        assertEquals(1, db.itemsPage(0, 10, "ب-99").size)
        assertEquals("شاي العروسة", db.itemsPage(0, 10, "ب-99")[0].name)
        assertEquals(0, db.itemsPage(0, 10, "مش موجود").size)
    }

    @Test
    fun altCodeSurvivesAnEdit() {
        val db = store()
        val id = db.saveItem(BackupStore.ItemDraft(name = "سكر", code = "S1", altCode = "بديل-1"))
        db.updateItem(id, BackupStore.ItemDraft(name = "سكر", code = "S1", altCode = "بديل-2", salePrice = 12.0))
        assertEquals("بديل-2", db.itemDetail(id)!!.altCode)
    }

    // ————————————————————— عمولة المندوب —————————————————————

    /** **التجميد**: نسبة المندوب بتتغيّر بعد الحفظ والفواتير القديمة ما بتتغيّرش. */
    @Test
    fun commissionIsFrozenAtSaveTime() {
        val db = store()
        val repId = db.saveRep("أحمد", "0100", 5.0, 0.0)
        val first = db.saveInvoice(invoice(total = 1000.0, repId = repId, repName = "أحمد", rate = 5.0))
        assertEquals(50.0, db.invoiceDetail(first)!!.commission, 0.001)

        // نسبة المندوب بقت ١٠٪ — الفاتورة القديمة زي ما هي
        db.saveRep("أحمد", "0100", 10.0, 0.0, repId)
        assertEquals(50.0, db.invoiceDetail(first)!!.commission, 0.001)

        // فاتورة جديدة بتاخد النسبة الجديدة
        val second = db.saveInvoice(invoice(total = 1000.0, repId = repId, repName = "أحمد", rate = 10.0))
        assertEquals(100.0, db.invoiceDetail(second)!!.commission, 0.001)
        assertEquals(50.0, db.invoiceDetail(first)!!.commission, 0.001)
    }

    @Test
    fun commissionIsStoredOnTheDocument() {
        val db = store()
        val id = db.saveInvoice(invoice(total = 400.0, repId = "r1", repName = "منى", rate = 2.5, fixed = 5.0))
        val d = db.invoiceDetail(id)!!
        assertEquals("منى", d.repName)
        assertEquals(2.5, d.commissionRate, 0.001)
        assertEquals(5.0, d.commissionFixed, 0.001)
        assertEquals(15.0, d.commission, 0.001)
    }

    /** تقرير الفترة: ٣ فواتير + مرتجع = ٤ مستندات، صافي ١٤٠٠، عمولة ٥٦ (زي الحساب اليدوي). */
    @Test
    fun reportSumsThePeriodLikeTheHandCalculation() {
        val db = store()
        val repId = db.saveRep("أحمد", "", 3.0, 7.0)
        db.saveInvoice(invoice(total = 1000.0, repId = repId, repName = "أحمد", rate = 3.0, fixed = 7.0))
        db.saveInvoice(invoice(type = "cash_sale", total = 500.0, repId = repId, repName = "أحمد", rate = 3.0, fixed = 7.0))
        db.saveInvoice(invoice(total = 200.0, repId = repId, repName = "أحمد", rate = 3.0, fixed = 7.0))
        db.saveInvoice(invoice(type = "sale_return", total = 300.0, repId = repId, repName = "أحمد", rate = 3.0, fixed = 7.0))
        val rows = db.repCommissions("2026-12-28", "2026-12-28")
        assertEquals(1, rows.size)
        assertEquals(3, rows[0].invoices)
        assertEquals(1, rows[0].returns)
        assertEquals(1400.0, rows[0].sales, 0.001)
        assertEquals(56.0, rows[0].commission, 0.001)
    }

    /** مستند من غير مندوب ما بيدخلش تقرير المناديب. */
    @Test
    fun documentsWithoutARepStayOutOfTheReport() {
        val db = store()
        db.saveInvoice(invoice(total = 900.0))
        assertEquals(0, db.repCommissions("2000-01-01", "2030-01-01").size)
    }

    @Test
    fun repWithDocumentsCannotBeDeleted() {
        val db = store()
        val repId = db.saveRep("أحمد", "", 5.0, 0.0)
        db.saveInvoice(invoice(total = 100.0, repId = repId, repName = "أحمد", rate = 5.0))
        assertNotNull(db.deleteRep(repId))
        val free = db.saveRep("بلا مستندات", "", 5.0, 0.0)
        assertNull(db.deleteRep(free))
    }

    // ————————————————————— النسخة الاحتياطية —————————————————————

    /** **العمود الجديد بيلف في النسخة الاحتياطية**: تصدير ثم استيراد في قاعدة جديدة = نفس الأرقام. */
    @Test
    fun backupRoundTripKeepsAltCodeAndCommission() {
        val db = store()
        val itemId = db.saveItem(BackupStore.ItemDraft(name = "شاي", code = "A-1", altCode = "بديل-7", salePrice = 50.0))
        val repId = db.saveRep("أحمد", "0100", 4.0, 2.0)
        val invId = db.saveInvoice(
            invoice(
                total = 250.0,
                lines = listOf(BackupStore.DraftLine(productId = itemId, productName = "شاي", unit = null, qty = 5.0, price = 50.0)),
                repId = repId, repName = "أحمد", rate = 4.0, fixed = 2.0,
            )
        )
        val out = ByteArrayOutputStream()
        db.exportBackup(out)
        val gz = out.toByteArray()
        assertTrue(gz.size > 0)

        val fresh = store()
        fresh.importBackup(ByteArrayInputStream(gz))
        assertEquals("بديل-7", fresh.itemDetail(itemId)!!.altCode)
        assertEquals(12.0, fresh.invoiceDetail(invId)!!.commission, 0.001) // ٢٥٠ × ٤٪ + ٢
        assertEquals("أحمد", fresh.invoiceDetail(invId)!!.repName)
        assertEquals(1, fresh.reps().size)
        assertEquals(4.0, fresh.reps()[0].rate, 0.001)
        assertEquals(2.0, fresh.reps()[0].fixed, 0.001)
        // والتقرير على القاعدة المستعادة بنفس الرقم
        assertEquals(12.0, fresh.repCommissions("2026-12-28", "2026-12-28")[0].commission, 0.001)
    }

    // ————————————————————— الترقية الإضافية —————————————————————

    /**
     * **قاعدة قديمة**: من غير جدول المناديب ومن غير الأعمدة الجديدة. `applyAdditions` بتضيفهم
     * وبتحافظ على كل صف موجود — مفيش مسح ولا فقدان (قاعدة مينا).
     */
    @Test
    fun additionsUpgradeAnOldDatabaseWithoutLosingRows() {
        val db = store()
        val itemId = db.saveItem(BackupStore.ItemDraft(name = "سكر", code = "S-1", salePrice = 30.0))
        val invId = db.saveInvoice(invoice(total = 120.0))
        // نرجّع القاعدة لشكلها القديم: نشيل الجدول والأعمدة الجديدة وعلامة الإضافات
        val old = storeWithRaw(db)
        for (col in listOf("alt_code")) old.exec("ALTER TABLE products DROP COLUMN $col")
        for (col in listOf("rep_id", "rep_name", "commission_rate", "commission_fixed", "commission_amount")) {
            old.exec("ALTER TABLE invoices DROP COLUMN $col")
        }
        old.exec("DROP TABLE reps")
        old.exec("DELETE FROM meta WHERE key = 'schema_additions'")

        // الكود الجديد بيفتح نفس القاعدة
        db.ensureAdditions()

        // البيانات لسه مكانها
        assertEquals("سكر", db.itemDetail(itemId)!!.name)
        assertEquals(120.0, db.invoiceDetail(invId)!!.total, 0.001)
        // والأعمدة والجدول بقوا موجودين وشغالين
        db.updateItem(itemId, BackupStore.ItemDraft(name = "سكر", code = "S-1", altCode = "جديد", salePrice = 30.0))
        assertEquals("جديد", db.itemDetail(itemId)!!.altCode)
        assertEquals(0, db.reps().size)
        val repId = db.saveRep("مندوب", "", 5.0, 0.0)
        val second = db.saveInvoice(invoice(total = 100.0, repId = repId, repName = "مندوب", rate = 5.0))
        assertEquals(5.0, db.invoiceDetail(second)!!.commission, 0.001)
    }

    /** الوصول لنفس القاعدة من غير العميل — عشان الاختبار يقدر يشيل أعمدة زي القاعدة القديمة. */
    private fun storeWithRaw(db: BackupStore): Sql {
        val f = BackupStore::class.java.getDeclaredField("sql")
        f.isAccessible = true
        return f.get(db) as Sql
    }

    /** الملف المصدَّر جدول جدول: جدول `reps` موجود، والصفوف نفسها. */
    @Test
    fun exportedFileCarriesTheRepsTable() {
        val db = store()
        db.saveRep("أحمد", "0100", 4.0, 2.0)
        val out = ByteArrayOutputStream()
        db.exportBackup(out)
        val text = java.util.zip.GZIPInputStream(ByteArrayInputStream(out.toByteArray())).reader(Charsets.UTF_8).readText()
        val json = JSONObject(text)
        assertTrue(json.has("reps"))
        assertEquals(1, json.getJSONArray("reps").length())
        assertEquals("أحمد", json.getJSONArray("reps").getJSONObject(0).getString("name"))
    }
}
