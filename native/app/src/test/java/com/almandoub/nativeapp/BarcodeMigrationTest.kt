package com.almandoub.nativeapp

import android.content.Context
import android.database.sqlite.SQLiteDatabase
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

/**
 * **الترقية بتحافظ على البيانات**: تليفون مينا عليه قاعدة بالإصدار ١٤ (من غير عمود باركود).
 * التطبيق الجديد لازم يفتحها، يضيف العمود، ويسيب كل صنف زي ما هو — من غير ما يمسح القاعدة
 * ويرجّع شاشة الاستيراد (اللي كانت بتحصل قبل كده مع كل تغيير في الشكل).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class BarcodeMigrationTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()
    private val dbName = "almandoub-native.db"

    /** قاعدة بشكل الإصدار ١٤: جدول الأصناف من غير عمود الباركود، وفيه صنف متسجل. */
    private fun oldDatabase(productId: String) {
        AndroidDb.closeCurrent()
        val file = ctx.getDatabasePath(dbName)
        for (suffix in listOf("", "-wal", "-shm")) {
            try {
                File(file.path + suffix).delete()
            } catch (ignored: Throwable) {
            }
        }
        file.parentFile?.mkdirs()
        val db = SQLiteDatabase.openOrCreateDatabase(file, null)
        try {
            val s = BackupStore(AndroidSql(db))
            // الملفات اتمسحت فوق، فالقاعدة فاضية — `createSchema` بتبني الشكل الحالي.
            s.createSchema()
            // **شكل ١٤ بالحرف**: نفس الجدول من غير `barcode`.
            db.execSQL("DROP TABLE products")
            db.execSQL(
                """CREATE TABLE products (
                    id TEXT PRIMARY KEY, name TEXT, code TEXT, qty REAL, sale_price REAL, cost_price REAL,
                    unit TEXT, min_qty REAL, unit2_name TEXT, unit2_factor REAL, unit2_price REAL,
                    qty_delta REAL, qty_on_hand REAL, count_ms INTEGER, delta_after_count REAL
                )""",
            )
            db.execSQL(
                "INSERT INTO products(id, name, code, qty, sale_price, cost_price, unit, min_qty) VALUES(?,?,?,?,?,?,?,?)",
                arrayOf<Any?>(productId, "شاي العروسة ٢٥٠ جم", "A-12", 7.0, 45.0, 40.0, "قطعة", 2.0),
            )
            db.execSQL("INSERT OR REPLACE INTO meta(key, value) VALUES('schema_version', '14')")
            // نفس اللي على الأجهزة الحقيقية: SQLiteOpenHelper بيكتب رقم الإصدار ده لوحده.
            db.execSQL("PRAGMA user_version = 3")
        } finally {
            db.close()
        }
    }

    @Test
    fun opening_an_old_database_adds_the_barcode_column_and_keeps_every_row() {
        oldDatabase("p-1")
        val s = AndroidDb.get(ctx)

        val row = s.itemsPage(0, 10, null).firstOrNull { it.id == "p-1" }
        assertNotNull("الصنف فضل مكانه بعد الترقية", row)
        assertEquals("شاي العروسة ٢٥٠ جم", row?.name)
        assertEquals("A-12", row?.code)
        assertEquals(7.0, row?.stored ?: 0.0, 0.001)

        // العمود الجديد موجود وفاضي: مفيش باركود اتخمّن من الكود.
        assertNull(s.itemDetail("p-1")?.barcode)
        // والكود القديم لسه بيتلاقى بالمسح (الأصناف القديمة باركودها في خانة الكود).
        assertEquals("p-1", s.byBarcode("A-12")?.id)
        assertTrue("الشكل بقى ١٥", s.schemaReady())
    }

    @Test
    fun a_barcode_can_be_saved_on_an_upgraded_database() {
        oldDatabase("p-2")
        val s = AndroidDb.get(ctx)
        val ok = s.updateItem(
            "p-2",
            BackupStore.ItemDraft(
                name = "شاي العروسة ٢٥٠ جم",
                code = "A-12",
                barcode = "6221031001234",
                unit = "قطعة",
                salePrice = 45.0,
                qty = 7.0,
            ),
        )
        assertTrue(ok)
        assertEquals("6221031001234", s.itemDetail("p-2")?.barcode)
        assertEquals("p-2", s.byBarcode("6221031001234")?.id)
    }

    @Test
    fun reopening_an_upgraded_database_neither_upgrades_again_nor_loses_the_row() {
        oldDatabase("p-3")
        AndroidDb.get(ctx).updateItem(
            "p-3",
            BackupStore.ItemDraft(name = "اسم بعد الترقية", barcode = "999888", unit = "قطعة", salePrice = 1.0, qty = 3.0),
        )
        // إغلاق وفتح تاني = نفس اللي بيحصل لما مينا يقفل البرنامج ويفتحه.
        AndroidDb.closeCurrent()
        val again = AndroidDb.get(ctx)
        assertEquals("اسم بعد الترقية", again.itemsPage(0, 10, null).firstOrNull { it.id == "p-3" }?.name)
        assertEquals("p-3", again.byBarcode("999888")?.id)
        assertTrue(again.schemaReady())
    }
}
