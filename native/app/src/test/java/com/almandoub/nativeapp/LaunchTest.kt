package com.almandoub.nativeapp

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * اختبار الفتح: التطبيق لازم يفتح من غير قاعدة خالص، ومع قاعدة قديمة (شكل 0.1.0)،
 * ومع قاعدة تالفة. أي استثناء هنا = التطبيق بيقفل عند المستخدم.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class LaunchTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun dbFile() = ctx.getDatabasePath("almandoub-native.db")

    private fun fresh() {
        AndroidDb.reset(ctx)
        dbFile().delete()
        java.io.File(dbFile().path + "-wal").delete()
        java.io.File(dbFile().path + "-shm").delete()
    }

    @Test
    fun opens_with_no_database() {
        fresh()
        val store = AndroidDb.get(ctx)
        assertEquals(0, store.countInvoices())
    }

    @Test
    fun opens_with_old_0_1_0_database() {
        fresh()
        dbFile().parentFile?.mkdirs()
        // نفس شكل 0.1.0: جدول rows + meta، وإصدار 1
        val db = SQLiteDatabase.openOrCreateDatabase(dbFile(), null)
        db.execSQL("CREATE TABLE rows (tbl TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT, json TEXT NOT NULL, PRIMARY KEY (tbl, seq))")
        db.execSQL("CREATE INDEX i_rows_tbl_id ON rows(tbl, id)")
        db.execSQL("CREATE TABLE invoices (id TEXT PRIMARY KEY, number TEXT, number_tail INTEGER, type TEXT, party_id TEXT, party_name TEXT, total REAL, paid REAL, created_at TEXT, cairo_day TEXT, cairo_month TEXT)")
        db.execSQL("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
        db.execSQL("INSERT INTO meta(key,value) VALUES('table_order','[\"invoices\"]')")
        db.execSQL("PRAGMA user_version=1")
        db.close()

        val store = AndroidDb.get(ctx)
        assertNotNull(store)
        assertEquals(0, store.countInvoices())
    }

    @Test
    fun opens_with_corrupt_database_fails_without_wiping_it() {
        fresh()
        dbFile().parentFile?.mkdirs()
        dbFile().writeText("this is not a database at all")
        var threw = false
        try {
            AndroidDb.get(ctx)
        } catch (e: Throwable) {
            threw = true
        }
        assertTrue("قاعدة تالفة لازم تظهر كخطأ، مش تتشال", threw)
        assertTrue(dbFile().exists())
    }

    @Test
    fun activity_starts() {
        fresh()
        val controller = Robolectric.buildActivity(MainActivity::class.java).setup()
        assertNotNull(controller.get())
    }

    @Test
    fun activity_starts_with_old_database() {
        opens_with_old_0_1_0_database()
        AndroidDb.reset(ctx)
        val controller = Robolectric.buildActivity(MainActivity::class.java).setup()
        assertNotNull(controller.get())
    }
}
