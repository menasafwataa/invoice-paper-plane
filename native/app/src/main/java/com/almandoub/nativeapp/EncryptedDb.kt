package com.almandoub.nativeapp

import android.content.Context
import java.io.Closeable
import java.io.File
import net.sqlcipher.Cursor
import net.sqlcipher.database.SQLiteDatabase as CipherDb

/**
 * **تشفير قاعدة البيانات على الجهاز** — SQLCipher بدل SQLite العادي.
 *
 * قبل كده كان ملف `almandoub-native.db` SQLite عادي: أي حد يوصل للملف (جهاز مفتوح/روت، صورة
 * قرص، أو نسخة موقّعة بالمفتاح المسرّب) يفتحه ويقرا كل العملاء والفواتير والأرصدة بأسمائهم.
 *
 * القواعد هنا:
 * - **المفتاح بيتولّد على الجهاز** (٣٢ بايت عشوائي) وبيتحفظ في [SecureStore] — يعني جوه
 *   Android Keystore. مش في الكود، ومش في الـprefs كنص، ومش في الريبو.
 * - **الترقية مسار واحد آمن**: قاعدة قديمة غير مشفّرة بتتفتح بمفتاح فاضي، بتتنسخ لجديدة مشفّرة
 *   (`sqlcipher_export`)، بتتحقق، وبعدها بس الأصل بيتمسح.
 * - **الفشل ما بيمسحش حاجة**: لو التشفير أو التحقق فشل، القاعدة القديمة تفضل مكانها والتطبيق
 *   بيقول الخطأ.
 *
 * ملاحظة تشغيلية: أي كود بيفتح ملف القاعدة لازم يعدّي من هنا (فتح عادي · فتح للقراءة · قاعدة
 * مرحلة للاستيراد) — فتح الملف بـSQLite العادي على قاعدة مشفّرة بيرمي «file is not a database».
 */
object EncryptedDb {

    /** مفتاح القاعدة في التخزين المشفّر — القيمة نفسها مش بتظهر في أي ملف مقروء. */
    private const val PASS_KEY = "db_passphrase_v1"

    /** طول المفتاح العشوائي بالبايت (٦٤ حرف hex). */
    private const val PASS_BYTES = 32

    /** أول ١٦ بايت في أي قاعدة SQLite عادية. */
    private val PLAIN_HEADER = "SQLite format 3".toByteArray(Charsets.US_ASCII)

    /**
     * **قاعدة تالفة ما تتمسحش** (١ يناير ٢٠٢٧).
     *
     * لما الفتح بقى مباشر على `SQLiteDatabase`، وقع المعالج اللي كان بيقفل الملف بس: المعالج
     * **الافتراضي في أندرويد بيمسح ملف القاعدة** لما يلاقيه تالف (`DefaultDatabaseErrorHandler`
     * بينادي `deleteDatabase`). يعني قاعدة فيها بيانات مينا تتشال، والبرنامج يفتح فاضي كأن
     * المستخدم جديد. التستات (`LaunchTest` · `MigrationTest`) اللي بتقيس ده كانت بتفشل، وكانت
     * بتقول الحقيقة.
     *
     * المعالجين دول بيقفلو الملف بس، والخطأ بيطلع للمستخدم عشان يسترجع نسخة احتياطية.
     */
    private val keepFileOnCorruption = android.database.DatabaseErrorHandler { db ->
        try { db?.close() } catch (ignored: Throwable) {}
    }

    private val keepFileOnCipherCorruption = net.sqlcipher.DatabaseErrorHandler { db ->
        try { db?.close() } catch (ignored: Throwable) {}
    }

    /** رسالة منع الفتح لما القاعدة مشفّرة ومفتاحها مش موجود. */
    const val LOST_KEY_MESSAGE =
        "مفتاح تشفير القاعدة مش موجود على التليفون. القاعدة اللي عليه مشفّرة ومش بتتفتح " +
            "غير بالمفتاح ده — استرجع نسخة احتياطية من شاشة «نسخة احتياطية». متمسحش البيانات."

    /**
     * **قرار «المفتاح ضاع»** كدالة نقيّة: بيتفحص من غير مكتبة التشفير ومن غير Keystore،
     * وبيتنادى في [open] **قبل** أي توليد مفتاح. بترجّع رسالة المنع أو `null`.
     */
    internal fun lostKeyMessage(fileExists: Boolean, encrypted: Boolean, storedKey: String?): String? =
        if (fileExists && encrypted && storedKey.isNullOrBlank()) LOST_KEY_MESSAGE else null

    /**
     * **مفتاح التستات بس — ممنوع تتغيّر من كود التطبيق.**
     *
     * مكتبة SQLCipher الأصلية (`libsqlcipher.so`) مش بتتحمّل في تستات الوحدة على الـJVM
     * (Robolectric)، فأي تست بيفتح قاعدة كان بيفشل بـ`UnsatisfiedLinkError`. الخاصية دي بتخلي
     * التست يفتح SQLite عادي **بدل** SQLCipher.
     *
     * - القيمة الافتراضية **`false`**، ومفيش أي كود إنتاج بيغيّرها (مفيش كشف بيئة زي
     *   `Build.FINGERPRINT` — ده باب خلفي لو اتزوّر).
     * - التستات بس هي اللي بتحطها `true` في التجهيز.
     * - `EncryptedDbGuardTest` بيثبت إن الافتراضي `false` وإن المسار الحقيقي لسه بيمر على SQLCipher.
     */
    /** القيمة المعلنة للافتراضي — التست بيتأكد منها بدل ما يقرا الخاصية (بتتغيّر في التستات). */
    internal const val FORCE_PLAIN_DEFAULT = false

    /**
     * **للتستات بس — ممنوع تتغيّر من كود التطبيق.**
     *
     * ومش بس كده: **مالهاش أي تأثير في نسخة الإصدار**. [plainAllowedForTests] بترجّع `false`
     * دايمًا لو [BuildConfig.DEBUG] = `false`، فحتى لو سطر في موديول التطبيق قلّبها `true`،
     * نسخة المستخدم بتفتح القاعدة بـSQLCipher. (١ يناير ٢٠٢٧)
     */
    @androidx.annotation.VisibleForTesting(otherwise = androidx.annotation.VisibleForTesting.PRIVATE)
    @Volatile
    internal var forcePlainForTests: Boolean = FORCE_PLAIN_DEFAULT

    /**
     * **هل مسار التستات شغال فعلاً؟** لازم الاتنين: الطلب من التست **و** نسخة debug.
     * في نسخة الإصدار: `false` مهما كانت قيمة [forcePlainForTests].
     */
    private fun plainAllowedForTests(): Boolean = forcePlainForTests && BuildConfig.DEBUG

    /** مقبض القاعدة المفتوحة — SQLCipher في الإنتاج، SQLite عادي في التستات بس. */
    class Handle(
        private val cipher: CipherDb?,
        private val plain: android.database.sqlite.SQLiteDatabase?,
        private val file: File,
    ) : Closeable {
        val sql: Sql = when {
            cipher != null -> SqlCipherSql(cipher)
            plain != null -> AndroidSql(plain)
            else -> throw IllegalStateException("مقبض القاعدة فاضي — مفيش قاعدة اتفتحت")
        }

        override fun close() {
            try { cipher?.close() } catch (ignored: Throwable) {}
            try { plain?.close() } catch (ignored: Throwable) {}
        }

        fun path(): String = file.path
    }

    /** تحميل مكتبة SQLCipher الأصلية — لازم قبل أي فتح. */
    fun loadLibraries(context: Context) {
        try {
            CipherDb.loadLibs(context.applicationContext)
        } catch (e: Throwable) {
            // مش بنرمي هنا: الفتح نفسه هو اللي بيقول الخطأ.
        }
    }

    /**
     * **مفتاح القاعدة**: بيتولّد أول مرة ويفضل هو هو. لو الـKeystore مش متاح، بيرمي استثناء —
     * وممنوع نكمل بمفتاح جنب البيانات (ده بيبقى تشفير على الورق بس).
     */
    /** خيط واحد لكل عمليات مفتاح القاعدة — الـKeystore كله بره الـmain thread. */
    @Volatile
    private var keyThread: java.util.concurrent.ExecutorService = newKeyThread()

    private fun newKeyThread(): java.util.concurrent.ExecutorService =
        java.util.concurrent.Executors.newSingleThreadExecutor { r ->
            Thread(r, KEY_THREAD_NAME).apply { isDaemon = true }
        }

    private const val KEY_THREAD_NAME = "almandoub-db-key"

    /**
     * **للتست بس**: خيط المفتاح واحد ومشترك بين كل التستات في نفس الـJVM. لو كان مشغول بمهمة
     * من تست سابق، الطلب الجديد بيستنى في الطابور، وبعد ٢٠ ثانية `future.cancel(true)` بيلغيه
     * قبل ما يبدأ — فـ`lastKeyThread` يفضل `null` والتست يقول «المفتاح اشتغل على الخيط الرئيسي»
     * وهو ما اشتغلش أصلًا. بنقفل الخيط القديم ونفتح واحد نضيف قبل القياس.
     */
    @androidx.annotation.VisibleForTesting
    internal fun resetKeyThreadForTests() {
        try { keyThread.shutdownNow() } catch (ignored: Throwable) {}
        keyThread = newKeyThread()
        lastKeyThread = null
    }

    /** للتست بس: اسم الخيط اللي اشتغل عليه المفتاح آخر مرة. */
    @androidx.annotation.VisibleForTesting
    @Volatile
    internal var lastKeyThread: String? = null

    /**
     * **مفتاح القاعدة من غير Keystore على الـmain thread** (١ يناير ٢٠٢٧).
     *
     * توليد/قراءة/كتابة مفتاح الـKeystore عملية بطيئة على التليفونات الضعيفة، و`AndroidDb.get`
     * بتتنادى من شاشات كتير على الخيط الرئيسي. هنا: لو إحنا على الخيط الرئيسي، الشغل كله بيروح
     * خيط واحد مخصص، والـmain thread بيستنى النتيجة بمهلة (مفيش تعليق مفتوح).
     *
     * **مفيش قفل متبادل**: الخيط المخصص مش بينادي `open` ولا بياخد `OPEN_LOCK`، فانتظار الـmain
     * thread ليه ما بيعملش deadlock. ولو الطلب جه من خيط خلفي أصلًا (التحميل المسبق في
     * [AlmandoubApp]) بننفّذ على طول.
     */
    private fun passphraseAwayFromMain(context: Context): String {
        val app = context.applicationContext
        val onMain = try {
            android.os.Looper.myLooper() != null &&
                android.os.Looper.myLooper() == android.os.Looper.getMainLooper()
        } catch (e: Throwable) {
            false
        }
        if (!onMain) return passphrase(app)
        val future = keyThread.submit(java.util.concurrent.Callable { passphrase(app) })
        return try {
            future.get(KEY_TIMEOUT_SECONDS, java.util.concurrent.TimeUnit.SECONDS)
        } catch (e: java.util.concurrent.TimeoutException) {
            future.cancel(true)
            throw IllegalStateException(
                "مفتاح تشفير القاعدة اتأخر عن $KEY_TIMEOUT_SECONDS ثانية — اقفل البرنامج وافتحه تاني. البيانات زي ما هي.",
            )
        } catch (e: java.util.concurrent.ExecutionException) {
            throw (e.cause as? Throwable) ?: e
        }
    }

    /** أقصى انتظار للمفتاح قبل ما نقول للمستخدم إنه اتأخر. */
    private const val KEY_TIMEOUT_SECONDS = 20L

    fun passphrase(context: Context): String {
        lastKeyThread = Thread.currentThread().name
        val app = context.applicationContext
        SecureStore.get(app, PASS_KEY)?.let { if (it.isNotBlank()) return it }
        val fresh = newPassphrase()
        if (!SecureStore.put(app, PASS_KEY, fresh)) {
            throw IllegalStateException(
                "مش قادر أولّد مفتاح تشفير على الجهاز (Keystore مش متاح) — القاعدة ما اتفتحتش.",
            )
        }
        return SecureStore.get(app, PASS_KEY) ?: fresh
    }

    private fun newPassphrase(): String {
        val bytes = ByteArray(PASS_BYTES)
        java.security.SecureRandom().nextBytes(bytes)
        val sb = StringBuilder(PASS_BYTES * 2)
        for (b in bytes) sb.append("%02x".format(b))
        return sb.toString()
    }

    /** هل الملف ده قاعدة مشفّرة؟ (أول ١٦ بايت مش «SQLite format 3»). */
    fun isEncrypted(file: File): Boolean {
        if (!file.exists() || file.length() < PLAIN_HEADER.size) return false
        return try {
            file.inputStream().use { input ->
                val head = ByteArray(PLAIN_HEADER.size)
                var got = 0
                while (got < head.size) {
                    val n = input.read(head, got, head.size - got)
                    if (n <= 0) break
                    got += n
                }
                got == head.size && !head.contentEquals(PLAIN_HEADER)
            }
        } catch (e: Throwable) {
            false
        }
    }

    /**
     * **فتح القاعدة (أو إنشاؤها) مشفّرة** — بيعمل ترقية تلقائية لقاعدة قديمة غير مشفّرة.
     * بيرجّع مقبض جاهز، أو بيرمي استثناء بالسبب (والملف القديم زي ما هو).
     */
    fun open(context: Context, name: String, version: Int): Handle = synchronized(OPEN_LOCK) {
        val app = context.applicationContext
        loadLibraries(app)
        val file = app.getDatabasePath(name)
        file.parentFile?.mkdirs()

        // **مسار التستات** (١ يناير ٢٠٢٧): SQLite عادي، قبل أي لمسة لمكتبة التشفير.
        // مقفول في نسخة الإصدار: [plainAllowedForTests] بترجّع false لو `BuildConfig.DEBUG` false.
        if (plainAllowedForTests()) {
            val plainDb = android.database.sqlite.SQLiteDatabase.openOrCreateDatabase(
                file.path,
                null,
                keepFileOnCorruption,
            )
            if (plainDb.version < version) {
                try { plainDb.version = version } catch (ignored: Throwable) {}
            }
            return Handle(cipher = null, plain = plainDb, file = file)
        }

        // **المفتاح ضاع؟ — الفحص قبل أي توليد** (١ يناير ٢٠٢٧): قاعدة مشفّرة موجودة ومفيش مفتاح
        // محفوظ يبقى **ممنوع** نولّد مفتاح جديد.
        // **كان فيه عيب هنا**: `passphrase()` كانت بتتنادى الأول، وهي بتولّد مفتاح وتكتبه لو
        // مفيش مفتاح — فالفحص بعدها كان بيلاقي المفتاح الجديد دايمًا وما بيتحققش أبدًا. النتيجة
        // على الأرض: قاعدة مشفّرة قديمة + مفتاح ضايع يبقى «file is not a database» وزرار «مسح» بس.
        if (file.exists() && isEncrypted(file)) {
            val stored = try { SecureStore.get(app, PASS_KEY) } catch (e: Throwable) { null }
            lostKeyMessage(fileExists = true, encrypted = true, storedKey = stored)?.let {
                throw IllegalStateException(it)
            }
        }

        val pass = passphraseAwayFromMain(app)
        if (file.exists() && !isEncrypted(file)) {
            upgradePlain(file, pass)
        }
        val db = CipherDb.openOrCreateDatabase(file, pass, null, null, keepFileOnCipherCorruption)
        try { db.rawExecSQL("PRAGMA foreign_keys = ON") } catch (ignored: Throwable) {}
        if (db.version < version) {
            try { db.version = version } catch (ignored: Throwable) {}
        }
        Handle(cipher = db, plain = null, file = file)
    }

    /**
     * **الترقية بتحصل مرة واحدة**: قفل واحد حوالين الفتح، عشان لو التطبيق فتح القاعدة من خيطين
     * في نفس اللحظة (تحميل مسبق + شاشة) ما يحصلش نسختين مشفّرتين على نفس الملف.
     */
    private val OPEN_LOCK = Any()

    /**
     * **فتح للقراءة فقط بمقبض موحّد** — SQLCipher في الإنتاج، SQLite عادي في التستات.
     * الشاشة اللي بتقارن أرقام الجهاز بعد الاستعادة بتمسك `Sql` من هنا، فالمقارنة نفسها
     * بتشتغل في التستات كمان (كانت بتتخطى لأن مكتبة التشفير مش بتتحمّل على الـJVM).
     */
    fun openReadOnlyHandle(context: Context, file: File): Handle {
        loadLibraries(context)
        if (plainAllowedForTests()) {
            val plain = android.database.sqlite.SQLiteDatabase.openDatabase(
                file.path, null, android.database.sqlite.SQLiteDatabase.OPEN_READONLY,
            )
            return Handle(cipher = null, plain = plain, file = file)
        }
        return Handle(cipher = openReadOnly(context, file), plain = null, file = file)
    }

    /** فتح قاعدة معيّنة للقراءة فقط (نفس مفتاح الجهاز) — للفحص بعد الاستعادة. */
    fun openReadOnly(context: Context, file: File): CipherDb {
        loadLibraries(context)
        return CipherDb.openDatabase(
            file.path,
            passphraseAwayFromMain(context),
            null,
            CipherDb.OPEN_READONLY,
            null,
            keepFileOnCipherCorruption,
        )
    }

    /** فتح قاعدة معيّنة للقراءة والكتابة (نفس مفتاح الجهاز) — نسخة القياس في [SpeedHarness]. */
    fun openReadWrite(context: Context, file: File): CipherDb {
        loadLibraries(context)
        return CipherDb.openDatabase(file.path, passphraseAwayFromMain(context), null, CipherDb.OPEN_READWRITE)
    }

    /** فتح قاعدة مرحلة (ملف جديد) مشفّرة — مسار الاستيراد/الاستعادة. */
    fun openOrCreate(context: Context, file: File): CipherDb {
        loadLibraries(context)
        file.parentFile?.mkdirs()
        return CipherDb.openOrCreateDatabase(
            file,
            passphraseAwayFromMain(context),
            null,
            null,
            keepFileOnCipherCorruption,
        )
    }

    /**
     * **ترقية قاعدة قديمة غير مشفّرة**: نسخة مشفّرة جديدة، تحقق، وبعدها بس مسح الأصل.
     * لو أي خطوة فشلت: الملف الجديد بيتمسح، والأصل ما بيتلمسش.
     */
    private fun upgradePlain(file: File, pass: String) {
        val target = File(file.parentFile, file.name + "-enc")
        try { target.delete() } catch (ignored: Throwable) {}
        var source: CipherDb? = null
        try {
            // مفتاح فاضي = افتح قاعدة عادية (ده سلوك SQLCipher المقصود للترقية).
            source = CipherDb.openDatabase(file.path, "", null, CipherDb.OPEN_READWRITE)
            val version = source.version
            source.rawExecSQL("ATTACH DATABASE ${quote(target.path)} AS encrypted KEY ${quote(pass)}")
            source.rawExecSQL("SELECT sqlcipher_export('encrypted')")
            source.rawExecSQL("PRAGMA encrypted.user_version = $version")
            source.rawExecSQL("DETACH DATABASE encrypted")
            source.close()
            source = null

            // **تحقق قبل أي مسح**: القاعدة الجديدة بتتفتح بالمفتاح وبتعدّي فحص السلامة.
            val check = CipherDb.openDatabase(target.path, pass, null, CipherDb.OPEN_READONLY)
            val ok = try {
                var integrity = ""
                var tables = 0
                val c1 = check.rawQuery("PRAGMA integrity_check", null)
                try { if (c1.moveToFirst()) integrity = c1.getString(0) ?: "" } finally { c1.close() }
                val c2 = check.rawQuery("SELECT count(*) FROM sqlite_master WHERE type='table'", null)
                try { if (c2.moveToFirst()) tables = c2.getInt(0) } finally { c2.close() }
                integrity.equals("ok", ignoreCase = true) && tables > 0 && check.version == version
            } finally {
                try { check.close() } catch (ignored: Throwable) {}
            }
            if (!ok) throw IllegalStateException("القاعدة المشفّرة ما عدّتش التحقق — الأصل ما اتمسحش")

            // **التبديل**: الأصل بيتشال بعد ما الجديدة اتأكدت.
            if (!target.renameTo(file)) {
                if (!file.delete() || !target.renameTo(file)) {
                    throw IllegalStateException("مش قادر أبدّل القاعدة المشفّرة مكان القديمة")
                }
            }
            for (suffix in listOf("-wal", "-shm", "-journal")) {
                try { File(file.path + suffix).delete() } catch (ignored: Throwable) {}
            }
        } catch (e: Throwable) {
            try { source?.close() } catch (ignored: Throwable) {}
            // **كل آثار المحاولة الفاشلة بتتمسح**: الملف النص-مشفّر وملف الـjournal بتاعه
            // (لو العملية اتقتلت في النص، journal بيفضل جنبه وممكن يلخبط المحاولة اللي بعدها).
            for (suffix in listOf("", "-journal", "-wal", "-shm")) {
                try { File(target.path + suffix).delete() } catch (ignored: Throwable) {}
            }
            throw IllegalStateException("تشفير القاعدة فشل — بياناتك زي ما هي: ${e.message}", e)
        }
    }

    /** اقتباس نص في SQL (المسار أو المفتاح) — `'` بتتضاعف. */
    private fun quote(value: String): String = "'" + value.replace("'", "''") + "'"
}

/** تنفيذ [Sql] فوق قاعدة SQLCipher. */
class SqlCipherSql(private val db: CipherDb) : Sql {

    override fun exec(sql: String, args: List<Any?>) {
        db.execSQL(sql, args.toTypedArray())
    }

    override fun query(sql: String, args: List<Any?>): List<List<Any?>> {
        val c: Cursor = db.rawQuery(sql, args.map { it?.toString() }.toTypedArray())
        try {
            val out = ArrayList<List<Any?>>(c.count)
            while (c.moveToNext()) {
                val row = ArrayList<Any?>(c.columnCount)
                for (i in 0 until c.columnCount) {
                    row.add(
                        when (c.getType(i)) {
                            Cursor.FIELD_TYPE_INTEGER -> c.getLong(i)
                            Cursor.FIELD_TYPE_FLOAT -> c.getDouble(i)
                            Cursor.FIELD_TYPE_NULL -> null
                            Cursor.FIELD_TYPE_BLOB -> c.getBlob(i)
                            else -> c.getString(i)
                        },
                    )
                }
                out.add(row)
            }
            return out
        } finally {
            try { c.close() } catch (ignored: Throwable) {}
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
