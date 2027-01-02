package com.almandoub.nativeapp

import android.app.Activity
import com.almandoub.nativeapp.backup.BackupAppSettings
import com.almandoub.nativeapp.backup.BackupCrypto
import com.almandoub.nativeapp.backup.BackupFile
import com.almandoub.nativeapp.backup.BackupNumbers
import com.almandoub.nativeapp.backup.BackupReport
import com.almandoub.nativeapp.backup.BackupRestore
import java.io.File

/**
 * **مسار استرجاع واحد لكل الأزرار** (ob-111g).
 *
 * كان فيه مسارين لنفس العملية بمستويين مختلفين: شاشة «نسخة احتياطية» بـ٥ بوابات، وزر «استورد
 * نسخة» في الشاشة الرئيسية بينادي `AndroidDb.importStaged` على طول — والاستيراد بيمسح الملف
 * القديم بعد التبديل، يعني **مفيش رجوع**. ملف سليم الشكل وناقص صفوف كان يستبدل شغل المستخدم
 * ويقول «استوردت ٤٠٠٠ فاتورة».
 *
 * الخمس بوابات بقوا هنا مرة واحدة، ومحدش بينادي `importStaged` مباشرة:
 * ١) فحص الملف مقابل بيانه ومقابل أرقام الجهاز — **قبل أي كتابة**.
 * ٢) نسخة أمان من اللي على الجهاز.
 * ٣) الاستيراد على قاعدة مرحلة والتبديل مرة واحدة.
 * ٤) تحقق بعد الاستعادة: كل جدول وكل مجموع فلوس.
 * ٥) الأرقام مش مطابقة ⇒ رجوع تلقائي للنسخة اللي كانت على الجهاز.
 */
object RestoreFlow {

    /**
     * نتيجة الاستعادة. `db` هو المقبض اللي الشاشة تكمل بيه (جديد لو نجحت، مرجوع لو فشلت).
     * `wrongPassword` معناها الملف مقفول بكلمة سر تانية — الشاشة تسأل وتعيد، مش تعرض رسالة فشل.
     */
    data class Result(
        val ok: Boolean,
        val headline: String,
        val lines: List<String>,
        val db: BackupStore,
        val wrongPassword: Boolean = false,
    )

    /**
     * **اختبار**: بيخلّي قراءة أرقام الجهاز ترجع `null` عشان نتأكد إن البوابة بترفض بدل ما تتخطى.
     */
    @Volatile
    var forceNoDeviceNumbersForTests: Boolean = false

    /**
     * **سؤال كلمة السر وإعادة المحاولة** (ob-111j): مكان واحد للشاشتين. قبل كده شاشة النسخة
     * الاحتياطية كانت بتسأل، والشاشة الرئيسية ما كانتش بتسأل خالص — فنسخة من تليفون تاني كانت
     * طريق مسدود من زر «استورد نسخة».
     */
    /** عدد محاولات كلمة السر في المحاولة الواحدة — بيتصفّر مع كل استعادة جديدة. */
    @Volatile
    private var passwordAttempts = 0

    /**
     * **ملف جديد اتختار** ⇒ عدّاد المحاولات يبدأ من الأول (عيب ٣٩).
     *
     * قبل كده كان بيتصفّر في أول كل `run`، فكل إعادة محاولة بتصفّره — يعني رسالة «الكلمة مش
     * مظبوطة» وحد الـ٣ محاولات **مستحيل يوصلوا**، والمستخدم يفضل يشوف «الملف ده مشفّر» على
     * طول. التصفير مكانه: اختيار ملف جديد، أو نجاح الاستعادة.
     */
    fun resetPasswordAttempts() {
        passwordAttempts = 0
    }

    /**
     * **سؤال كلمة السر** (ob-111j · ob-111L): النص بيتغيّر مع المحاولة —
     * الأولى بتقول إن الملف مشفّر فعلًا، واللي بعدها «الكلمة مش مظبوطة»، وبعد ٣ محاولات
     * رسالة نهائية بتقول إن الملف مش هيتفتح من غير الكلمة الصح — **من غير ما تقفل الشاشة**.
     * قبل كده الديالوج كان بيعيد نفس النص بالحرف، فالمستخدم ما كانش يعرف إن الكلمة غلط.
     */
    fun askPassword(activity: Activity, onRetry: () -> Unit) {
        com.almandoub.nativeapp.backup.BackupPassword.clear()
        passwordAttempts++
        if (passwordAttempts > 3) {
            activity.runOnUiThread {
                Tokens.dialog(activity)
                    .setTitle("مش قادر أفتح النسخة")
                    .setMessage(
                        "الملف ده مشفّر، ومش هيتفتح من غير كلمة السر اللي اتعمل بيها.\n" +
                            "جرّبه على التليفون اللي اتعملت عليه النسخة، أو اطلب من اللي عملها كلمة السر.",
                    )
                    .setPositiveButton("تمام", null)
                    .show()
            }
            return
        }
        val first = passwordAttempts == 1
        activity.runOnUiThread {
            BackupPasswordPrompt.askPassword(
                activity,
                if (first) "الملف ده مشفّر — لازم كلمة السر" else "الكلمة مش مظبوطة",
                if (first) {
                    "النسخة دي مشفّرة، وكل ما فيها مقفول بكلمة السر اللي اتعملت بيها. اكتبها عشان نفتحها."
                } else {
                    "الكلمة اللي كتبتها ما فتحتش النسخة. جرّب تاني (محاولة " + passwordAttempts + " من ٣)."
                },
            ) { retry ->
                if (retry == null) return@askPassword
                com.almandoub.nativeapp.backup.BackupPassword.set(retry)
                onRetry()
            }
        }
    }

    /**
     * **فحص قبل التنفيذ** (٢ يناير ٢٠٢٧): بيرجّع التحذيرات بس — ملف من نسخة قديمة مفيهوش بيان،
     * أو ملف البرنامج القديم قال إنه ناقص. الشاشة بتعرضها وتقرر، ومفيش استيراد صامت لملف ناقص.
     */
    fun preflight(context: android.content.Context, file: File, db: BackupStore): List<String> = try {
        val before = withReadOnlySql(context) { sql -> if (sql == null) null else BackupNumbers.fromSql(sql) }
        BackupRestore(db, context.cacheDir).inspect(file, before).warnings
    } catch (e: Throwable) {
        emptyList()
    }

    /** `progress` بيتنادى من الخيط الحالي (خيط خلفي) — الشاشة هي اللي تنقل للنص للواجهة. */
    fun run(context: android.content.Context, file: File, db: BackupStore, progress: (String) -> Unit): Result {
        val cacheDir = context.cacheDir
        var safety: File? = null
        // **نسخة الأمان ما تتمسحش لو الرجوع فشل** (ob-111k): قبل كده الـ`finally` كان بيمسحها في
        // كل الحالات — فلو `BackupOpen.rollback` رمى، القاعدة تفضل فيها بيانات الملف اللي ما طابقش،
        // وآخر نسخة من بيانات المستخدم القديمة تتمسح، والرسالة تقول «القاعدة القديمة زي ما هي».
        var keepSafety = false
        try {
            // ١) البوابة: الملف مقابل بيانه، ومقابل اللي على الجهاز. مفيش كتابة قبل كده.
            val before = withReadOnlySql(context) { sql -> if (sql == null) null else BackupNumbers.fromSql(sql) }
            // **مفيش مطابقة من غير أرقام الجهاز** (ob-111j · قرار ب٣-٢٥): قبل كده لو المقبض رجع
            // `null` كنا بنكمل ونقارن الملف ببيانه هو بس — يعني ممكن نستبدل ١٣ ألف مستند بـ٤٠٠٠
            // ونقول «كل الأرقام مطابقة». القاعدة اللي فيها بيانات ما بتتستبدلش من غير مطابقة.
            if (before == null && hasData(db)) {
                return Result(
                    false,
                    "مش قادر أقرا أرقام الجهاز للمقارنة — مش هستبدل بيانات من غير مطابقة",
                    listOf("اقفل البرنامج وافتحه تاني وجرّب. لو المشكلة فضلت، اعمل نسخة احتياطية قبل أي محاولة تانية."),
                    db,
                )
            }
            val restore = BackupRestore(db, cacheDir)
            val inspection = restore.inspect(file, before)
            if (!inspection.ok) {
                return Result(false, "الاستعادة اترفضت — القاعدة ما اتلمستش", inspection.problems.map { "⚠ $it" }, db)
            }
            val legacyWarnings = inspection.warnings
            val manifest = inspection.manifest
                ?: return Result(
                    false,
                    "الاستعادة اترفضت — الملف مفيهوش بيان أرقام",
                    listOf("الملف مش نسخة من المندوب"),
                    db,
                )
            inspection.appSettings?.let { BackupAppSettings.decode(it) }
            val appSettingsBefore = AppSettingsBackup.capture(context)
            db.setBackupAppSettings(appSettingsBefore)
            progress("بيسترجع…")

            // ٢) نسخة أمان من اللي على الجهاز، عشان الرجوع يبقى ممكن لو الأرقام ما طابقتش.
            safety = restore.safetyCopy()

            // ٣) الاستعادة على قاعدة مرحلة والتبديل مرة واحدة.
            val stats = BackupOpen.withPlain(file) { plain ->
                AndroidDb.importStaged(
                    context,
                    plain.inputStream(),
                    onProgress = { p -> progress("بيسترجع… " + p.table + ": " + BackupReport.count(p.rows)) },
                )
            }
            val fresh = AndroidDb.get(context)

            // ٤) التحقق بعد الاستعادة: كل جدول وكل مجموع فلوس.
            val landing = withReadOnlySql(context) { sql ->
                BackupRestore(fresh, cacheDir).verifyLanded(manifest, sql, legacyFile = inspection.legacyFile)
            }
            if (landing.ok) {
                try {
                    inspection.appSettings?.let { AppSettingsBackup.restore(context, it) }
                } catch (settingsError: Throwable) {
                    val back = safety
                    val rolled = if (back != null) {
                        try {
                            BackupOpen.rollback(context, back)
                        } catch (rollbackError: Throwable) {
                            keepSafety = true
                            logRollbackFailure(context, back, rollbackError)
                            return rollbackFailed(back, rollbackError, fresh)
                        }
                    } else fresh
                    try { AppSettingsBackup.restore(context, appSettingsBefore) } catch (ignored: Throwable) {}
                    return Result(
                        false,
                        "الاستعادة فشلت أثناء إعدادات المحل — رجّعت النسخة السابقة",
                        listOf("${settingsError.javaClass.simpleName}: ${settingsError.message}"),
                        rolled,
                    )
                }
                val lines = ArrayList<String>()
                // **تحذيرات الملف القديم/الناقص** بتظهر في تقرير النتيجة كمان، مش في الشاشة بس.
                lines.addAll(legacyWarnings.map { "⚠ $it" })
                lines.add("الملف: " + BackupReport.summary(landing.expected))
                lines.add("نزل: " + BackupReport.count(stats.rows) + " صف في " + BackupReport.duration(stats.ms))
                lines.add("التحقق " + BackupReport.duration(landing.ms))
                lines.addAll(BackupReport.tableLines(landing.stored))
                // **الاستعادة نجحت** ⇒ عدّاد محاولات الكلمة يبدأ من الأول.
                passwordAttempts = 0
                // **الاستعادة ما بتفصلش الجهاز** (٢ يناير ٢٠٢٧): مندوب عنده نسخة قديمة يعمل استعادة
                // ومش موجود فيها ⇒ لو فصلناه الجهاز غير المربوط = جهاز المالك، يعني تصعيد ملكية
                // بأرشيف قديم. الجهاز بيفضل مربوط وحالته `REMOVED` ⇒ الشاشة بتقفل، والمخرج على
                // الشاشة دي: «عندي كود» بكود عضو نشط، أو «افصل الجهاز عن العضو» برقم صاحب الحساب.
                return Result(true, "✓ الاستعادة تمت — كل الأرقام مطابقة للبيان", lines, fresh)
            }

            // ٥) الأرقام مش مطابقة: بترجع النسخة اللي كانت قبل الاستعادة.
            progress("الأرقام مش مطابقة — بيرجّع النسخة القديمة…")
            val back = safety
            val rolled = if (back != null) {
                try {
                    BackupOpen.rollback(context, back)
                } catch (rollbackError: Throwable) {
                    // **الرجوع نفسه فشل**: ما نكدبش على المستخدم — نسخة الأمان بتفضل، والمسار
                    // بيتقال في الشاشة وبيتسجل في سجل النشاط.
                    keepSafety = true
                    logRollbackFailure(context, back, rollbackError)
                    return rollbackFailed(back, rollbackError, fresh)
                }
            } else fresh
            try { AppSettingsBackup.restore(context, appSettingsBefore) } catch (ignored: Throwable) {}
            // **الأرقام نفسها في الرسالة** (٢ يناير ٢٠٢٧): مينا شاف «الأرقام ما تطابقتش» من غير
            // رقم واحد. التقرير لازم يقول الملف فيه كام واتكتب كام قبل أي سبب تاني.
            val numbers = ArrayList<String>()
            numbers.add(
                "الملف: فواتير " + BackupReport.count(landing.expected.count("invoices")) +
                    " · بنود " + BackupReport.count(landing.expected.count("invoice_items")) +
                    " · عملاء " + BackupReport.count(landing.expected.count("customers")),
            )
            numbers.add(
                "اتكتب: فواتير " + BackupReport.count(landing.stored.count("invoices")) +
                    " · بنود " + BackupReport.count(landing.stored.count("invoice_items")) +
                    " · عملاء " + BackupReport.count(landing.stored.count("customers")),
            )
            numbers.addAll(landing.problems.map { "⚠ $it" })
            return Result(
                false,
                if (back != null) "⚠ الأرقام ما طابقتش — رجّعت البيانات اللي كانت على الجهاز"
                else "⚠ الأرقام ما طابقتش — والجهاز كان فاضي قبلها",
                numbers,
                rolled,
            )
        } catch (e: Throwable) {
            // **كلمة السر مش مظبوطة**: الملف اتعمل على تليفون تاني بكلمة تانية — الشاشة تسأل وتعيد.
            if (e is BackupCrypto.WrongPassword || e is BackupFile.PasswordRequired) {
                return Result(false, "كلمة السر مش مظبوطة", emptyList(), db, wrongPassword = true)
            }
            return Result(
                false,
                "الاستعادة فشلت — القاعدة القديمة زي ما هي",
                listOf("${e.javaClass.simpleName}: ${e.message}"),
                db,
            )
        } finally {
            if (!keepSafety) safety?.delete()
        }
    }

    /** **الرجوع فشل**: نسخة الأمان محفوظة، والمسار بيتقال للمستخدم وبيتسجل في سجل النشاط. */
    private fun rollbackFailed(safety: File, error: Throwable, db: BackupStore): Result = Result(
        false,
        "⚠ الرجوع فشل — نسختك اللي قبل الاستعادة محفوظة في " + safety.absolutePath,
        listOf(
            "البيانات اللي في القاعدة دلوقتي هي بيانات الملف اللي ما طابقش.",
            "النسخة القديمة موجودة في المسار اللي فوق — متعملش استيراد تاني قبل ما تاخدها.",
            "${error.javaClass.simpleName}: ${error.message}",
        ),
        db,
    )

    /** أثر في سجل النشاط — عشان لو الشاشة اتقفل يبقى فيه دليل على الفشل. */
    private fun logRollbackFailure(context: android.content.Context, safety: File, error: Throwable) {
        try {
            CrashLog.record(
                context,
                "error",
                "الرجوع بعد استعادة فاشلة فشل — نسخة الأمان: " + safety.absolutePath,
                error.stackTraceToString(),
            )
        } catch (ignored: Throwable) {
        }
    }

    /** **القاعدة فيها شغل؟** لو فيها أي حاجة، ما ينفعش تتستبدل من غير مطابقة (ob-111j). */
    private fun hasData(db: BackupStore): Boolean = try {
        db.countInvoices() > 0 || db.countItems() > 0 || db.countParties("customer") > 0
    } catch (e: Throwable) {
        // **مش قادر أعد ⇒ اعتبرها فيها بيانات**: الرفض أرخص من استبدال شغل من غير مطابقة.
        true
    }

    /** وصول للقاعدة للقراءة فقط للمقارنة — نفس المسار اللي شاشة النسخة الاحتياطية بتستخدمه. */
    private fun <T> withReadOnlySql(context: android.content.Context, block: (Sql?) -> T): T {
        if (forceNoDeviceNumbersForTests) return block(null)
        val file = context.getDatabasePath("almandoub-native.db")
        if (!file.exists()) return block(null)
        val handle = try {
            EncryptedDb.openReadOnlyHandle(context, file)
        } catch (e: Throwable) {
            return block(null)
        }
        return try {
            block(handle.sql)
        } finally {
            try { handle.close() } catch (ignored: Throwable) {}
        }
    }
}
