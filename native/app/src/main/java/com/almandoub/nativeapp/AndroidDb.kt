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

    /**
     * **رقم شكل القاعدة**: `SQLiteOpenHelper` بيقارن رقم الملف المخزّن بالرقم ده، ولو ملف
     * المرحلة اتقري برقم أقل بينادي `onUpgrade` — اللي بيمسح الجداول. عشان كده ملف المرحلة
     * بيتختم بالرقم ده قبل التبديل، وإلا الاستيراد بيتشال أول ما التطبيق يتفتح تاني.
     */
    private const val DB_VERSION = 3

    @Volatile
    private var store: BackupStore? = null

    /** مقبض القاعدة الحالية — بنقفله قبل ما نبدّل ملف القاعدة. */
    private var helper: SQLiteOpenHelper? = null

    /**
     * **مسح مدمر بقرار المستخدم فقط**: قبل أي حذف بياخد نسخة احتياطية من ملف القاعدة
     * (والـWAL لو موجود) ويرجّع مسارها. لو النسخة الاحتياطية فشلت، القاعدة ما بتتمسحش.
     * ممنوع ناديه من مسار الفتح التلقائي — الفتح الفاشل يظهر كخطأ مع إعادة محاولة.
     */
    fun reset(context: Context): java.io.File? {
        synchronized(this) {
            closeCurrent()
            val app = context.applicationContext
            val file = app.getDatabasePath(NAME)
            var backup: java.io.File? = null
            if (file.exists()) {
                val stamp = java.text.SimpleDateFormat("yyyyMMdd-HHmmss", java.util.Locale.US)
                    .format(java.util.Date())
                var candidate = java.io.File(file.parentFile, file.name + ".backup-" + stamp)
                var n = 1
                while (candidate.exists()) {
                    candidate = java.io.File(file.parentFile, file.name + ".backup-" + stamp + "-" + n)
                    n++
                }
                try {
                    file.copyTo(candidate, overwrite = false)
                    for (suffix in listOf("-wal", "-shm")) {
                        val side = java.io.File(file.path + suffix)
                        if (side.exists()) side.copyTo(java.io.File(candidate.path + suffix), overwrite = false)
                    }
                    backup = candidate
                } catch (e: Throwable) {
                    try { candidate.delete() } catch (ignored: Throwable) {}
                    throw IllegalStateException("مش قادر آخد نسخة احتياطية قبل المسح: ${e.message}", e)
                }
            }
            try { file.delete() } catch (ignored: Throwable) {}
            try { java.io.File(file.path + "-wal").delete() } catch (ignored: Throwable) {}
            try { java.io.File(file.path + "-shm").delete() } catch (ignored: Throwable) {}
            store = null
            return backup
        }
    }

    /** نقفل القاعدة الحالية قبل تبديل الملف (وإلا الملف مفتوح ومش بيتغيّر). */
    fun closeCurrent() {
        synchronized(this) {
            try { helper?.close() } catch (ignored: Throwable) {}
            helper = null
            store = null
        }
    }

    /**
     * **الاستيراد الآمن**: بنقرا الملف في قاعدة مرحلة لوحدها، والقاعدة الحيّة ما بتتلمسش خالص
     * — فالشاشة ما بتتجمّدش، ولو حصل أي فشل في النص الشغل القديم بيفضل زي ما هو بالحرف.
     * ولما يخلص بنبدّل الملف مرة واحدة.
     */
    /**
     * **استيراد «احفظ الفواتير» بنفس قاعدة المرحلة**: الملف بيتقرا في قاعدة منفصلة،
     * والقديم ما بيتلمسش لحد ما الاستيراد يخلص بنجاح — ولو فشل أو اتلغى، بياناته زي ما هي.
     */
    fun importHafezStaged(
        context: Context,
        sourceFile: java.io.File,
        onProgress: (String) -> Unit = {},
        shouldCancel: () -> Boolean = { false },
    ): BackupStore.ImportStats {
        val app = context.applicationContext
        val live = app.getDatabasePath(NAME)
        val staging = java.io.File(live.path + "-import")
        fun drop(f: java.io.File) {
            try { f.delete() } catch (ignored: Throwable) {}
        }
        drop(staging); drop(java.io.File(staging.path + "-wal")); drop(java.io.File(staging.path + "-shm"))
        live.parentFile?.mkdirs()
        val sdb = android.database.sqlite.SQLiteDatabase.openOrCreateDatabase(staging, null)
        val tmp = java.io.File(app.cacheDir, "hafez-import.json.gz")
        try {
            sdb.execSQL("PRAGMA synchronous=NORMAL")
            val stagingStore = BackupStore(AndroidSql(sdb)) { staging.length() }
            if (!stagingStore.schemaReady()) {
                stagingStore.createSchema()
                stagingStore.markSchemaReady()
            }
            val stats = stagingStore.importHafez(HafezSqlite.open(sourceFile.path), tmp, onProgress)
            // **ختم الشكل بعد الاستيراد**: الاستيراد بيمسح الجداول ويبنيها من جديد، وعلامة
            // الشكل بتتمسح معاها. من غير الختم ده التطبيق بيفتح الملف ويفتكره قديم فيمسح
            // البيانات المستوردة كلها. (بق حقيقي: الاستيراد كان بيضيع أول ما البرنامج يتقفل.)
            stagingStore.markSchemaReady()
            sdb.execSQL("PRAGMA user_version = " + DB_VERSION)
            sdb.close()
            drop(tmp)
            closeCurrent()
            val old = java.io.File(live.path + "-old")
            drop(old); drop(java.io.File(old.path + "-wal")); drop(java.io.File(old.path + "-shm"))
            if (live.exists() && !live.renameTo(old)) throw IllegalStateException("مش قادر أزحزح القاعدة القديمة")
            if (!staging.renameTo(live)) {
                old.renameTo(live)
                throw IllegalStateException("مش قادر أحط القاعدة الجديدة")
            }
            for (suffix in listOf("-wal", "-shm")) {
                val from = java.io.File(staging.path + suffix)
                if (from.exists()) from.renameTo(java.io.File(live.path + suffix))
            }
            drop(old); drop(java.io.File(old.path + "-wal")); drop(java.io.File(old.path + "-shm"))
            return stats
        } catch (e: Throwable) {
            try { sdb.close() } catch (ignored: Throwable) {}
            drop(tmp)
            drop(staging); drop(java.io.File(staging.path + "-wal")); drop(java.io.File(staging.path + "-shm"))
            throw e
        }
    }

    fun importStaged(
        context: Context,
        input: java.io.InputStream,
        onProgress: (BackupStore.ImportProgress) -> Unit = {},
        shouldCancel: () -> Boolean = { false },
    ): BackupStore.ImportStats {
        val app = context.applicationContext
        val live = app.getDatabasePath(NAME)
        val staging = java.io.File(live.path + "-import")
        fun drop(f: java.io.File) {
            try { f.delete() } catch (ignored: Throwable) {}
        }
        drop(staging); drop(java.io.File(staging.path + "-wal")); drop(java.io.File(staging.path + "-shm"))
        live.parentFile?.mkdirs()
        val sdb = android.database.sqlite.SQLiteDatabase.openOrCreateDatabase(staging, null)
        try {
            sdb.execSQL("PRAGMA synchronous=NORMAL")
            val stagingStore = BackupStore(AndroidSql(sdb)) { staging.length() }
            if (!stagingStore.schemaReady()) {
                stagingStore.createSchema()
                stagingStore.markSchemaReady()
            }
            val stats = stagingStore.importInto(input, onProgress, shouldCancel)
            // نفس الختم — مسار الاستعادة الكاملة كمان.
            stagingStore.markSchemaReady()
            sdb.execSQL("PRAGMA user_version = " + DB_VERSION)
            sdb.close()
            // **التبديل**: نقفل الحيّة، نزحزح القديمة، نحط المرحلة مكانها، نشيل القديمة.
            closeCurrent()
            val old = java.io.File(live.path + "-old")
            drop(old); drop(java.io.File(old.path + "-wal")); drop(java.io.File(old.path + "-shm"))
            if (live.exists() && !live.renameTo(old)) throw IllegalStateException("مش قادر أزحزح القاعدة القديمة")
            if (!staging.renameTo(live)) {
                // رجّع القديمة فورًا لو التبديل فشل
                old.renameTo(live)
                throw IllegalStateException("مش قادر أحط القاعدة الجديدة")
            }
            for (suffix in listOf("-wal", "-shm")) {
                val from = java.io.File(staging.path + suffix)
                if (from.exists()) from.renameTo(java.io.File(live.path + suffix))
            }
            drop(old); drop(java.io.File(old.path + "-wal")); drop(java.io.File(old.path + "-shm"))
            return stats
        } catch (e: Throwable) {
            try { sdb.close() } catch (ignored: Throwable) {}
            drop(staging); drop(java.io.File(staging.path + "-wal")); drop(java.io.File(staging.path + "-shm"))
            throw e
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

    /**
     * **فتح القاعدة بره الـmain thread** (١ يناير ٢٠٢٧): الشاشة بترسم فورًا، والقاعدة بتوصل
     * لما تجهز. الفتح العادي بقى ١–٤ مللي، لكن أول فتحة بعد ترقية/استيراد قديم ممكن تكون
     * `migrate()` كامل — وممنوع أي `await` على الـmain thread.
     */
    fun getAsync(context: Context, onReady: (BackupStore) -> Unit) {
        store?.let { onReady(it); return }
        val main = android.os.Handler(android.os.Looper.getMainLooper())
        Thread {
            val s = try {
                get(context)
            } catch (e: Throwable) {
                null
            }
            if (s != null) main.post { onReady(s) }
        }.apply { name = "db-open" }.start()
    }

    /**
     * **القاعدة لو مفتوحة** — من غير ما يفتحها. فحص الصلاحية بيتنادى من الشاشات على الـmain
     * thread، فممنوع يفتح القاعدة (الفتح الأول ممكن يعمل `migrate()`).
     */
    fun peek(): BackupStore? = store

    fun get(context: Context): BackupStore {
        store?.let { return it }
        synchronized(this) {
            store?.let { return it }
            val app = context.applicationContext
            // **قاعدة تالفة ما تتمسحش**: المعالج الافتراضي في Android بيمسح ملف القاعدة.
            // المعالج ده بيقفل الملف بس، والخطأ بيطلع للمستخدم مع إعادة محاولة.
            val keepOnCorruption = android.database.DatabaseErrorHandler { dbObj ->
                try { dbObj.close() } catch (ignored: Throwable) {}
            }
            val helper = object : SQLiteOpenHelper(app, NAME, null, DB_VERSION, keepOnCorruption) {
                override fun onCreate(db: SQLiteDatabase) {}

                // **مفيش مسح هنا**: الترقية الحقيقية اللي بتحافظ على كل صف بتحصل في
                // BackupStore.migrate() تحت. SQLiteOpenHelper بيحدّث user_version لوحده.
                override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
                    // لا تمسح أي جدول. migrate() هي اللي بتكمّل الشكل الجديد.
                }
            }
            this.helper = helper
            val db = helper.writableDatabase
            // **الفتح السريع** (٣٠ ديسمبر ٢٠٢٦): قبل كده كنا بنعمل ١٥ عملية كتابة (CREATE ...)
            // في كل فتحة، وده اللي خلّى فتح القاعدة ٥٦٠ مللي على تليفونه. دلوقتي بنبصّ على
            // `PRAGMA user_version` (قراءة واحدة) وبنعيد البناء بس لو الشكل اتغيّر.
            db.execSQL("PRAGMA synchronous=NORMAL")
            val s = BackupStore(AndroidSql(db)) {
                app.getDatabasePath(NAME).length()
            }
            if (!s.schemaReady()) {
                s.migrate()
            }
            // **إضافات الشكل على قاعدة موجودة** (مستويات الوحدة ٣ و٤ + جدول `settings` + عمودَي
            // الضريبة): بتتحط مرة واحدة من غير مسح، عشان بيانات المستورد تفضل زي ما هي.
            s.ensureAdditions()
            loadCurrency(app, s)
            store = s
            return s
        }
    }

    /**
     * **رمز العملة**: القاعدة هي المصدر (جدول `settings`)، وتفضيلات الجهاز بتحمله عبر
     * تبديل ملف القاعدة (استيراد/استعادة). الرمز بيتحط في [Currency] قبل أي شاشة تتبني.
     */
    private fun loadCurrency(app: Context, s: BackupStore) {
        val fromDb = s.currencySymbol()
        val fromPrefs = StoreInfo.currency(app)
        if (fromDb == null && fromPrefs.isNotEmpty()) s.setCurrencySymbol(fromPrefs)
        Currency.set(fromDb ?: fromPrefs)
    }
}
