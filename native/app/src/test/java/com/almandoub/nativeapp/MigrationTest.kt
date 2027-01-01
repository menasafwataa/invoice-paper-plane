package com.almandoub.nativeapp

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.GZIPOutputStream

/**
 * **الترقية الأمامية**: قاعدة بشكل قديم فيها صفوف حقيقية لازم تفضل بنفس الأعداد
 * ونفس الإجماليات بعد الفتح، من غير أي مسح.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class MigrationTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun dbFile() = ctx.getDatabasePath("almandoub-native.db")

    private fun clean() {
        AndroidDb.reset(ctx)
        dbFile().delete()
        File(dbFile().path + "-wal").delete()
        File(dbFile().path + "-shm").delete()
    }

    private fun gz(text: String): ByteArray {
        val out = ByteArrayOutputStream()
        GZIPOutputStream(out).use { it.write(text.toByteArray(Charsets.UTF_8)) }
        return out.toByteArray()
    }

    private fun oldSchema(db: SQLiteDatabase, withRowsTable: Boolean) {
        if (withRowsTable) {
            db.execSQL("CREATE TABLE rows (tbl TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT, json TEXT NOT NULL, PRIMARY KEY (tbl, seq))")
            db.execSQL("CREATE INDEX i_rows_tbl_id ON rows(tbl, id)")
        }
        db.execSQL("CREATE TABLE chunks (tbl TEXT NOT NULL, seq INTEGER NOT NULL, rows INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (tbl, seq))")
        db.execSQL("CREATE TABLE invoice_raw (id TEXT PRIMARY KEY, chunk INTEGER NOT NULL, idx INTEGER NOT NULL)")
        db.execSQL("CREATE TABLE invoices (id TEXT PRIMARY KEY, number TEXT, number_tail INTEGER, type TEXT, party_id TEXT, party_name TEXT, total REAL, paid REAL, created_at TEXT, cairo_day TEXT, cairo_month TEXT)")
        db.execSQL("CREATE TABLE invoice_items (id TEXT PRIMARY KEY, invoice_id TEXT, product_id TEXT, product_name TEXT, unit TEXT, qty REAL, price REAL, total REAL, unit_cost REAL)")
        db.execSQL("CREATE TABLE parties (id TEXT PRIMARY KEY, kind TEXT, name TEXT, phone TEXT, opening_balance REAL)")
        db.execSQL("CREATE TABLE payments (id TEXT PRIMARY KEY, party_type TEXT, party_id TEXT, amount REAL, method TEXT, created_at TEXT, invoice_id TEXT, cairo_day TEXT)")
        db.execSQL("CREATE TABLE products (id TEXT PRIMARY KEY, name TEXT, code TEXT, qty REAL, sale_price REAL, cost_price REAL)")
        db.execSQL("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
        db.execSQL("INSERT INTO meta(key,value) VALUES('schema_version','10')")
        db.execSQL("INSERT INTO meta(key,value) VALUES('table_order','[\"invoices\",\"invoice_items\",\"customers\",\"payments\",\"products\"]')")
        db.execSQL("PRAGMA user_version=2")
    }

    private fun sampleRows(): Map<String, List<JSONObject>> {
        val inv1 = JSONObject()
            .put("id", "inv-1").put("number", "CS-001").put("invoice_type", "credit_sale")
            .put("party_id", "cus-1").put("party_name", "عميل أول")
            .put("total", 150.0).put("paid_amount", 50.0)
            .put("created_at", "2026-12-01T10:00:00+02:00")
        val inv2 = JSONObject()
            .put("id", "inv-2").put("number", "CS-002").put("invoice_type", "credit_sale")
            .put("party_id", "cus-1").put("party_name", "عميل أول")
            .put("total", 250.0).put("paid_amount", 0.0)
            .put("created_at", "2026-12-02T10:00:00+02:00")
        val item1 = JSONObject()
            .put("id", "item-1").put("invoice_id", "inv-1").put("product_id", "prd-1")
            .put("product_name", "صنف أول").put("unit", "قطعة")
            .put("qty", 2.0).put("price", 75.0).put("total", 150.0).put("unit_cost", 40.0)
        val item2 = JSONObject()
            .put("id", "item-2").put("invoice_id", "inv-2").put("product_id", "prd-1")
            .put("product_name", "صنف أول").put("unit", "قطعة")
            .put("qty", 5.0).put("price", 50.0).put("total", 250.0).put("unit_cost", 40.0)
        val cus = JSONObject()
            .put("id", "cus-1").put("name", "عميل أول").put("phone", "01000000000")
            .put("opening_balance", 20.0)
        val pay = JSONObject()
            .put("id", "pay-1").put("party_type", "customer").put("party_id", "cus-1")
            .put("amount", 50.0).put("method", "cash")
            .put("created_at", "2026-12-03T10:00:00+02:00").put("invoice_id", "inv-1")
        val prd = JSONObject()
            .put("id", "prd-1").put("name", "صنف أول").put("code", "P1")
            .put("qty", 10.0).put("sale_price", 75.0).put("cost_price", 40.0)
        return linkedMapOf(
            "invoices" to listOf(inv1, inv2),
            "invoice_items" to listOf(item1, item2),
            "customers" to listOf(cus),
            "payments" to listOf(pay),
            "products" to listOf(prd),
        )
    }

    private fun writeChunks(db: SQLiteDatabase, rows: Map<String, List<JSONObject>>) {
        for ((tbl, list) in rows) {
            val text = list.joinToString(",") { it.toString() }
            db.execSQL(
                "INSERT INTO chunks(tbl, seq, rows, data) VALUES(?,?,?,?)",
                arrayOf(tbl, 0, list.size, gz(text)),
            )
        }
    }

    @Test
    fun old_shaped_database_keeps_every_row_and_total_after_upgrade() {
        clean()
        dbFile().parentFile?.mkdirs()
        val rows = sampleRows()
        val db = SQLiteDatabase.openOrCreateDatabase(dbFile(), null)
        oldSchema(db, withRowsTable = false)
        writeChunks(db, rows)
        // نسخة قديمة من جداول العرض (بدون الأعمدة الجديدة) — الترقية لازم تعيد بناءها من chunks.
        db.execSQL("INSERT INTO invoices(id, number, type, party_id, party_name, total, paid, created_at) VALUES('inv-1','CS-001','credit_sale','cus-1','عميل أول',150.0,50.0,'2026-12-01T10:00:00+02:00')")
        db.close()

        val store = AndroidDb.get(ctx)
        assertEquals(2, store.countInvoices())
        val page = store.pageInvoices(0, 10)
        assertEquals(400.0, page.sumOf { it.total }, 0.001)
        assertEquals("CS-001", store.invoiceNumber("inv-1"))
        assertEquals("CS-002", store.invoiceNumber("inv-2"))
        assertEquals(1, store.countParties("customer"))
        assertEquals(1, store.countItems())
        val party = store.partiesPage(0, 10, "customer").first()
        assertEquals("عميل أول", party.name)
        // 20 افتتاحي + (150-50) + 250 − 50 سند = 320
        assertEquals(320.0, party.balance, 0.001)
        val detail = store.invoiceDetail("inv-1")!!
        assertEquals(150.0, detail.total, 0.001)
        assertEquals(1, detail.lines.size)
        assertEquals(150.0, detail.linesSum, 0.001)

        // الصفوف الأصلية في chunks ما اتغيرتش.
        AndroidDb.closeCurrent()
        val check = SQLiteDatabase.openDatabase(dbFile().path, null, SQLiteDatabase.OPEN_READONLY)
        check.use {
            val count = it.rawQuery("SELECT SUM(rows) FROM chunks", null).use { c -> c.moveToFirst(); c.getInt(0) }
            assertEquals(7, count)
            val ver = it.rawQuery("SELECT value FROM meta WHERE key='schema_version'", null).use { c -> c.moveToFirst(); c.getString(0) }
            assertEquals("15", ver)
        }
    }

    @Test
    fun legacy_rows_table_is_converted_and_kept() {
        clean()
        dbFile().parentFile?.mkdirs()
        val rows = sampleRows()
        val db = SQLiteDatabase.openOrCreateDatabase(dbFile(), null)
        oldSchema(db, withRowsTable = true)
        // صف قديم في جدول العرض مش في rows — الترقية لازم تعيد بناء parties من الأصل.
        db.execSQL("INSERT INTO parties(id, kind, name, opening_balance) VALUES('stale','customer','صف قديم',0)")
        for ((tbl, list) in rows) {
            for ((seq, row) in list.withIndex()) {
                db.execSQL(
                    "INSERT INTO rows(tbl, seq, id, json) VALUES(?,?,?,?)",
                    arrayOf(tbl, seq, row.optString("id"), row.toString()),
                )
            }
        }
        db.close()

        val store = AndroidDb.get(ctx)
        assertEquals(2, store.countInvoices())
        assertEquals(400.0, store.pageInvoices(0, 10).sumOf { it.total }, 0.001)
        assertEquals(1, store.countParties("customer"))
        assertEquals("عميل أول", store.partiesPage(0, 10, "customer").first().name)
        assertEquals(1, store.countItems())

        // جدول rows القديم فضل موجود بكل صفوفه — ممنوع مسح جداول المستخدم.
        AndroidDb.closeCurrent()
        val check = SQLiteDatabase.openDatabase(dbFile().path, null, SQLiteDatabase.OPEN_READONLY)
        check.use {
            val count = it.rawQuery("SELECT COUNT(*) FROM rows", null).use { c -> c.moveToFirst(); c.getInt(0) }
            assertEquals(7, count)
        }
    }

    /**
     * **الترقية بتكمّل حتى لو صف قديم من غير يوم** (٢ يناير ٢٠٢٧): `cairo_day` عمود اتضاف بـALTER،
     * فالصفوف اللي قبله فاضي يومها، و`party_day`/`daily_product` بترفضه بـNOT NULL. قبل الإصلاح،
     * معاملة ابنة فاشلة كانت بتخلّي أندرويد يرجّع معاملة الترقية كلها **بصمت**: `countInvoices`
     * كانت ترجع ١ (الصف القديم بس) و`schemaReady` تفضل false.
     */
    @Test
    fun a_legacy_row_without_cairo_day_does_not_stop_the_migration() {
        clean()
        dbFile().parentFile?.mkdirs()
        val rows = sampleRows().toMutableMap()
        rows["invoices"] = rows.getValue("invoices") + JSONObject()
            .put("id", "inv-3").put("number", "CS-003").put("invoice_type", "credit_sale")
            .put("party_id", "cus-1").put("party_name", "عميل أول")
            .put("total", 300.0).put("paid_amount", 100.0)
            .put("created_at", "2026-12-05T10:00:00+02:00")
        rows["invoice_items"] = rows.getValue("invoice_items") + JSONObject()
            .put("id", "item-3").put("invoice_id", "inv-3").put("product_id", "prd-1")
            .put("product_name", "صنف أول").put("unit", "قطعة")
            .put("qty", 3.0).put("price", 100.0).put("total", 300.0).put("unit_cost", 40.0)
        val db = SQLiteDatabase.openOrCreateDatabase(dbFile(), null)
        oldSchema(db, withRowsTable = false)
        writeChunks(db, rows)
        // صف قديم من غير `cairo_day` — ده اللي كان بيوقّع الترقية كلها.
        db.execSQL("INSERT INTO invoices(id, number, type, party_id, party_name, total, paid, created_at) VALUES('inv-9','CS-009','credit_sale','cus-1','عميل أول',999.0,0.0,'2026-11-20T10:00:00+02:00')")
        db.close()

        val store = AndroidDb.get(ctx)
        assertEquals("الترقية لازم تكمّل بكل الفواتير", 3, store.countInvoices())
        assertEquals(700.0, store.pageInvoices(0, 10).sumOf { it.total }, 0.001)
        assertEquals("CS-003", store.invoiceNumber("inv-3"))
        // 20 افتتاحي + (150-50) + 250 + (300-100) − 50 سند = 520
        assertEquals(520.0, store.partiesPage(0, 10, "customer").first().balance, 0.001)
        assertTrue("الترقية لازم تختم الشكل", store.schemaReady())

        // فتحة تانية: مفيش ترقية تانية ومفيش رقم بيتغيّر.
        AndroidDb.closeCurrent()
        val again = AndroidDb.get(ctx)
        assertEquals(3, again.countInvoices())
        assertEquals(700.0, again.pageInvoices(0, 10).sumOf { it.total }, 0.001)
        assertTrue(again.schemaReady())
    }

    @Test
    fun corrupt_database_is_not_deleted_on_failed_open() {
        clean()
        dbFile().parentFile?.mkdirs()
        dbFile().writeText("this is not a database at all")
        val before = dbFile().readText()
        var threw = false
        try {
            AndroidDb.get(ctx)
        } catch (e: Throwable) {
            threw = true
        }
        assertTrue("فتح قاعدة تالفة لازم يرمي خطأ يظهر للمستخدم", threw)
        assertTrue("ملف القاعدة ما يتمسحش لوحده", dbFile().exists())
        assertEquals(before, dbFile().readText())
    }

    @Test
    fun explicit_reset_takes_a_backup_first() {
        clean()
        dbFile().parentFile?.mkdirs()
        dbFile().writeText("real company data")
        val backup = AndroidDb.reset(ctx)
        assertNotNull(backup)
        assertTrue(backup!!.exists())
        assertEquals("real company data", backup.readText())
        assertTrue(!dbFile().exists())
    }
}
