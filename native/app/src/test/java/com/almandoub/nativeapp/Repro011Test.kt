package com.almandoub.nativeapp

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** بيعيد مسار الفتح اللي كان في 0.1.1 بالحرف، عشان نعرف سبب القفل. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class Repro011Test {

    private val ctx: Context get() = RuntimeEnvironment.getApplication()
    private fun dbFile() = ctx.getDatabasePath("almandoub-native.db")

    /**
     * **قاعدة فاضية قبل المسار القديم**: من غير كده ملف v3 من تست سابق بيفضل في مكانه،
     * و`SQLiteOpenHelper(version = 2)` بيرفض يفتحه: «Can't downgrade database from version 3 to 2».
     */
    @Before
    fun freshDatabase() = TestState.freshDatabase(ctx)

    @Test
    fun old_db_then_0_1_1_path() {
        dbFile().parentFile?.mkdirs()
        dbFile().delete()
        val old = SQLiteDatabase.openOrCreateDatabase(dbFile(), null)
        old.execSQL("CREATE TABLE rows (tbl TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT, json TEXT NOT NULL, PRIMARY KEY (tbl, seq))")
        old.execSQL("CREATE INDEX i_rows_tbl_id ON rows(tbl, id)")
        old.execSQL("CREATE TABLE invoices (id TEXT PRIMARY KEY, number TEXT, number_tail INTEGER, type TEXT, party_id TEXT, party_name TEXT, total REAL, paid REAL, created_at TEXT, cairo_day TEXT, cairo_month TEXT)")
        old.execSQL("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
        old.execSQL("PRAGMA user_version=1")
        old.close()

        val helper = object : SQLiteOpenHelper(ctx, "almandoub-native.db", null, 2) {
            override fun onCreate(db: SQLiteDatabase) {}
            override fun onUpgrade(db: SQLiteDatabase, o: Int, n: Int) {
                for (t in listOf("rows", "chunks", "invoice_raw", "invoices", "invoice_items", "parties", "payments", "products", "meta")) {
                    db.execSQL("DROP TABLE IF EXISTS $t")
                }
            }
        }
        val store = BackupStore(AndroidSql(helper.writableDatabase))
        store.createSchema()
        println("REPRO: count=" + store.countInvoices())
    }
}
