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
                            // **BLOB لازم يتقري كـBLOB** (٣٠ ديسمبر ٢٠٢٦): قطع النسخة الأصلية
                            // محفوظة كـBLOB، وأندرويد بيرمي «Unable to convert BLOB to string»
                            // لو قريتها بـgetString — وده اللي وقّف الاستيراد على تليفون مينا.
                            Cursor.FIELD_TYPE_BLOB -> c.getBlob(i)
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

    /** قاعدة قديمة أو تالفة: تتشال، والتطبيق يفتح على شاشة الاستيراد بدل ما يقفل. */
    fun reset(context: Context) {
        synchronized(this) {
            store = null
            val app = context.applicationContext
            val file = app.getDatabasePath(NAME)
            try { file.delete() } catch (ignored: Throwable) {}
            try { java.io.File(file.path + "-wal").delete() } catch (ignored: Throwable) {}
            try { java.io.File(file.path + "-shm").delete() } catch (ignored: Throwable) {}
        }
    }

    /** هل شكل القاعدة اللي على الجهاز هو الشكل اللي الكود ده متوقعه؟ */
    fun schemaLooksCurrent(context: Context): Boolean {
        val file = context.applicationContext.getDatabasePath(NAME)
        if (!file.exists()) return true
        return try {
            val db = android.database.sqlite.SQLiteDatabase.openDatabase(
                file.path, null, android.database.sqlite.SQLiteDatabase.OPEN_READONLY,
            )
            db.use {
                val hasChunks = it.rawQuery(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='chunks' LIMIT 1", null,
                ).use { c -> c.moveToFirst() }
                val hasRows = it.rawQuery(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='rows' LIMIT 1", null,
                ).use { c -> c.moveToFirst() }
                hasChunks || !hasRows
            }
        } catch (e: Throwable) {
            false
        }
    }

    fun get(context: Context): BackupStore {
        store?.let { return it }
        synchronized(this) {
            store?.let { return it }
            val app = context.applicationContext
            val helper = object : SQLiteOpenHelper(app, NAME, null, 3) {
                override fun onCreate(db: SQLiteDatabase) {}

                // بناء تجريبي: لو الشكل اتغيّر، القاعدة تتبني من جديد والملف يستورد تاني.
                // (في نسخة الإصدار لازم ترقية بتحافظ على البيانات.)
                override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
                    for (t in listOf("rows", "chunks", "invoice_raw", "invoices", "invoice_items", "parties", "payments", "products", "meta")) {
                        db.execSQL("DROP TABLE IF EXISTS $t")
                    }
                }
            }
            val db = helper.writableDatabase
            // **الفتح السريع** (٣٠ ديسمبر ٢٠٢٦): قبل كده كنا بنعمل ١٥ عملية كتابة (CREATE ...)
            // في كل فتحة، وده اللي خلّى فتح القاعدة ٥٦٠ مللي على تليفونه. دلوقتي بنبصّ على
            // `PRAGMA user_version` (قراءة واحدة) وبنعيد البناء بس لو الشكل اتغيّر.
            db.execSQL("PRAGMA synchronous=NORMAL")
            val s = BackupStore(AndroidSql(db)) {
                app.getDatabasePath(NAME).length()
            }
            if (!s.schemaReady()) {
                s.dropAll()
                s.createSchema()
                s.markSchemaReady()
            }
            store = s
            return s
        }
    }
}
