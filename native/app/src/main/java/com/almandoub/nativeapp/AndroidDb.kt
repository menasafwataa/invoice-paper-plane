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
    const val DB_VERSION = 3

    @Volatile
    private var store: BackupStore? = null

    /** مقبض القاعدة الحالية — بنقفله قبل ما نبدّل ملف القاعدة. */
    private var helper: java.io.Closeable? = null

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
                    // **عدد النسخ محدود** (١ يناير ٢٠٢٧): كل مسح كان بيسيب نسخة كاملة جنب القاعدة
                    // ومحدش بيمسحها. بنسيب أحدث ٢ ونمسح الأقدم.
                    TempFiles.pruneDbBackups(app)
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
        // **قاعدة المرحلة مشفّرة بنفس مفتاح الجهاز** (١ يناير ٢٠٢٧): دي قاعدة كاملة فيها كل
        // البيانات المستوردة، وكانت بتتكتب SQLite عادي في الكاش.
        val sdb = EncryptedDb.openOrCreate(app, staging)
        val tmp = java.io.File(app.cacheDir, "hafez-import.json.gz")
        try {
            val stagingStore = BackupStore(SqlCipherSql(sdb)) { staging.length() }
            if (!stagingStore.schemaReady()) {
                stagingStore.createSchema()
                stagingStore.markSchemaReady()
            }
            val stats = stagingStore.importHafez(HafezSqlite.open(sourceFile.path), tmp, onProgress)
            // **ختم الشكل بعد الاستيراد**: الاستيراد بيمسح الجداول ويبنيها من جديد، وعلامة
            // الشكل بتتمسح معاها. من غير الختم ده التطبيق بيفتح الملف ويفتكره قديم فيمسح
            // البيانات المستوردة كلها. (بق حقيقي: الاستيراد كان بيضيع أول ما البرنامج يتقفل.)
            stagingStore.markSchemaReady()
            sdb.version = DB_VERSION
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
        // **قاعدة المرحلة مشفّرة** — نفس مفتاح الجهاز.
        val sdb = EncryptedDb.openOrCreate(app, staging)
        try {
            val stagingStore = BackupStore(SqlCipherSql(sdb)) { staging.length() }
            if (!stagingStore.schemaReady()) {
                stagingStore.createSchema()
                stagingStore.markSchemaReady()
            }
            val stats = stagingStore.importInto(input, onProgress, shouldCancel)
            // نفس الختم — مسار الاستعادة الكاملة كمان.
            stagingStore.markSchemaReady()
            sdb.version = DB_VERSION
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
            // **الفتح بمفتاح الجهاز**: قاعدة مشفّرة، فـSQLite العادي بيرمي «file is not a database».
            val db = EncryptedDb.openReadOnly(context, file)
            try {
                val hasChunks = db.rawQuery(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='chunks' LIMIT 1", null,
                ).let { c -> try { c.moveToFirst() } finally { c.close() } }
                val hasRows = db.rawQuery(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='rows' LIMIT 1", null,
                ).let { c -> try { c.moveToFirst() } finally { c.close() } }
                hasChunks || !hasRows
            } finally {
                try { db.close() } catch (ignored: Throwable) {}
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
    fun getAsync(
        context: Context,
        onError: ((Throwable) -> Unit)? = null,
        onReady: (BackupStore) -> Unit,
    ) {
        store?.let { onReady(it); return }
        val main = android.os.Handler(android.os.Looper.getMainLooper())
        Thread {
            // **الفشل بيتبلّغ** (٢ يناير ٢٠٢٧): قبل كده أي خطأ كان بيرجع null والـcallback
            // مش بيتنادى خالص — فشاشة الفاتورة كانت تفضل من غير قاعدة، المستخدم يكتب ويحفظ
            // و`save()` ترجع ساكتة، وهو ماشي فاكر إنه حفظ. `onError` هو اللي بيمنع ده.
            var failure: Throwable? = null
            val s = try {
                get(context)
            } catch (e: Throwable) {
                failure = e
                null
            }
            if (s != null) main.post { onReady(s) } else main.post { onError?.invoke(failure ?: IllegalStateException("القاعدة مش بتفتح")) }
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
            // **القاعدة مشفّرة** (١ يناير ٢٠٢٧): SQLCipher بمفتاح في Android Keystore. ولو فيه
            // قاعدة قديمة غير مشفّرة، [EncryptedDb.open] بيعمل الترقية مرة واحدة (نسخ مشفّر،
            // تحقق، وبعدها مسح الأصل).
            // **الفتح السريع** (٣٠ ديسمبر ٢٠٢٦): قبل كده كنا بنعمل ١٥ عملية كتابة (CREATE ...)
            // في كل فتحة، وده اللي خلّى فتح القاعدة ٥٦٠ مللي على تليفونه. دلوقتي بنبصّ على
            // `PRAGMA user_version` (قراءة واحدة) وبنعيد البناء بس لو الشكل اتغيّر.
            val handle = EncryptedDb.open(app, NAME, DB_VERSION)
            this.helper = handle
            val s = BackupStore(handle.sql) {
                app.getDatabasePath(NAME).length()
            }
            if (!s.schemaReady()) {
                // **تقدّم الترقية للشاشة** (ob-116): على قاعدة كبيرة الترقية بتاخد دقايق،
                // والشاشة كانت ساكتة طول الوقت.
                MigrationProgress.start()
                try {
                    s.migrate { stage -> MigrationProgress.update(stage) }
                } finally {
                    MigrationProgress.finish()
                }
            }
            // **إضافات الشكل على قاعدة موجودة** (مستويات الوحدة ٣ و٤ + جدول `settings` + عمودَي
            // الضريبة): بتتحط مرة واحدة من غير مسح، عشان بيانات المستورد تفضل زي ما هي.
            s.ensureAdditions()
            loadCurrency(app, s)
            // **نطاق المندوب** (عيب ١١): القوايم والعدّادات بتفلتر بمندوب المستخدم الحالي.
            s.repScope = StoreInfo.repScope(app, s)
            // **الشركة النشطة بره القاعدة** (قرار مينا ١ يناير ٢٠٢٧): بتفضل بعد القفل وإعادة
            // التشغيل، وما بتتغيّرش بالنسخة الاحتياطية. لو المفتاح المحفوظ مش موجود في القاعدة
            // (ملف شركة اتشال) بنرجع للمزروعة بدل ما الشاشات تفضل فاضية.
            val savedCompany = StoreInfo.companyId(app)
            val known = try { s.companies().map { it.id } } catch (e: Throwable) { emptyList() }
            s.activeCompanyId = if (known.contains(savedCompany)) savedCompany else DEFAULT_COMPANY_ID
            s.onCompanyChanged = { id -> StoreInfo.setCompanyId(app, id) }
            // **صور المستندات على القرص** (١ يناير ٢٠٢٧): الملفات في مجلد التطبيق، والقاعدة
            // فيها القايمة بس. `ensureTable` بضمان إن القاعدة القديمة (اللي اتعملت قبل الجدول)
            // تاخده من غير ترحيل كامل. والخطاف ده بيشيل ملفات المستند مع صفوفه عند الحذف.
            val photos = com.almandoub.nativeapp.Photos(s.sql, java.io.File(app.filesDir, "photos"))
            photos.ensureTable()
            s.onDocDeleted = { docId -> photos.deleteForDoc(docId) }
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
