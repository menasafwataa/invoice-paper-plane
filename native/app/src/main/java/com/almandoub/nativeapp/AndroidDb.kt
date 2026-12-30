package com.almandoub.nativeapp

import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/** تنفيذ `Sql` فوق SQLite بتاعة أندرويد. */
class AndroidSql(private val db: SQLiteDatabase) : Sql {

    override fun exec(sql: String, args: List<Any?>) {
        db.execSQL(sql, args.toTypedArray())
    }

    override fun query(sql: String, args: List<Any?>): List<List<Any?>> {
        db.rawQuery(sql, args.map { it?.toString() }.toTypedArray()).use { c ->
            val out = ArrayList<List<Any?>>(c.count)
            while (c.moveToNext()) {
                val row = ArrayList<Any?>(c.columnCount)
                for (i in 0 until c.columnCount) {
                    row.add(
                        when (c.getType(i)) {
                            Cursor.FIELD_TYPE_INTEGER -> c.getLong(i)
                            Cursor.FIELD_TYPE_FLOAT -> c.getDouble(i)
                            Cursor.FIELD_TYPE_NULL -> null
                            else -> c.getString(i)
                        }
                    )
                }
                out.add(row)
            }
            return out
        }
    }

    override fun <T> transaction(block: () -> T): T {
        db.beginTransaction()
        try {
            val result = block()
            db.setTransactionSuccessful()
            return result
        } finally {
            db.endTransaction()
        }
    }
}

/** القاعدة المحلية على الجهاز: ملف واحد في مساحة التطبيق. */
object AndroidDb {
    private const val NAME = "almandoub-native.db"

    @Volatile
    private var store: BackupStore? = null

    fun get(context: Context): BackupStore {
        store?.let { return it }
        synchronized(this) {
            store?.let { return it }
            val app = context.applicationContext
            val helper = object : SQLiteOpenHelper(app, NAME, null, 2) {
                override fun onCreate(db: SQLiteDatabase) {}

                // بناء تجريبي: لو الشكل اتغيّر، القاعدة تتبني من جديد والملف يستورد تاني.
                // (في نسخة الإصدار لازم ترقية بتحافظ على البيانات.)
                override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
                    for (t in listOf("rows", "chunks", "invoice_raw", "invoices", "invoice_items", "parties", "payments", "products", "meta")) {
                        db.execSQL("DROP TABLE IF EXISTS $t")
                    }
                }
            }
            val s = BackupStore(AndroidSql(helper.writableDatabase)) {
                app.getDatabasePath(NAME).length()
            }
            s.createSchema()
            store = s
            return s
        }
    }
}
