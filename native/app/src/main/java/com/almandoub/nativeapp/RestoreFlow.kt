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

    /** `progress` بيتنادى من الخيط الحالي (خيط خلفي) — الشاشة هي اللي تنقل للنص للواجهة. */
    fun run(activity: Activity, file: File, db: BackupStore, progress: (String) -> Unit): Result {
        val cacheDir = activity.cacheDir
        var safety: File? = null
        try {
            // ١) البوابة: الملف مقابل بيانه، ومقابل اللي على الجهاز. مفيش كتابة قبل كده.
            val before = withReadOnlySql(activity) { sql -> if (sql == null) null else BackupNumbers.fromSql(sql) }
            val restore = BackupRestore(db, cacheDir)
            val inspection = restore.inspect(file, before)
            if (!inspection.ok) {
                return Result(false, "الاستعادة اترفضت — القاعدة ما اتلمستش", inspection.problems.map { "⚠ $it" }, db)
            }
            val manifest = inspection.manifest
                ?: return Result(
                    false,
                    "الاستعادة اترفضت — الملف مفيهوش بيان أرقام",
                    listOf("الملف مش نسخة من المندوب"),
                    db,
                )
            inspection.appSettings?.let { BackupAppSettings.decode(it) }
            val appSettingsBefore = AppSettingsBackup.capture(activity)
            db.setBackupAppSettings(appSettingsBefore)
            progress("بيسترجع…")

            // ٢) نسخة أمان من اللي على الجهاز، عشان الرجوع يبقى ممكن لو الأرقام ما طابقتش.
            safety = restore.safetyCopy()

            // ٣) الاستعادة على قاعدة مرحلة والتبديل مرة واحدة.
            val stats = BackupOpen.withPlain(file) { plain ->
                AndroidDb.importStaged(
                    activity,
                    plain.inputStream(),
                    onProgress = { p -> progress("بيسترجع… " + p.table + ": " + BackupReport.count(p.rows)) },
                )
            }
            val fresh = AndroidDb.get(activity)

            // ٤) التحقق بعد الاستعادة: كل جدول وكل مجموع فلوس.
            val landing = withReadOnlySql(activity) { sql -> BackupRestore(fresh, cacheDir).verifyLanded(manifest, sql) }
            if (landing.ok) {
                try {
                    inspection.appSettings?.let { AppSettingsBackup.restore(activity, it) }
                } catch (settingsError: Throwable) {
                    val back = safety
                    val rolled = if (back != null) BackupOpen.rollback(activity, back) else fresh
                    try { AppSettingsBackup.restore(activity, appSettingsBefore) } catch (ignored: Throwable) {}
                    return Result(
                        false,
                        "الاستعادة فشلت أثناء إعدادات المحل — رجّعت النسخة السابقة",
                        listOf("${settingsError.javaClass.simpleName}: ${settingsError.message}"),
                        rolled,
                    )
                }
                val lines = ArrayList<String>()
                lines.add("الملف: " + BackupReport.summary(landing.expected))
                lines.add("نزل: " + BackupReport.count(stats.rows) + " صف في " + BackupReport.duration(stats.ms))
                lines.add("التحقق " + BackupReport.duration(landing.ms))
                lines.addAll(BackupReport.tableLines(landing.stored))
                return Result(true, "✓ الاستعادة تمت — كل الأرقام مطابقة للبيان", lines, fresh)
            }

            // ٥) الأرقام مش مطابقة: بترجع النسخة اللي كانت قبل الاستعادة.
            progress("الأرقام مش مطابقة — بيرجّع النسخة القديمة…")
            val back = safety
            val rolled = if (back != null) BackupOpen.rollback(activity, back) else fresh
            try { AppSettingsBackup.restore(activity, appSettingsBefore) } catch (ignored: Throwable) {}
            return Result(
                false,
                if (back != null) "⚠ الأرقام ما طابقتش — رجّعت البيانات اللي كانت على الجهاز"
                else "⚠ الأرقام ما طابقتش — والجهاز كان فاضي قبلها",
                landing.problems.map { "⚠ $it" },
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
            safety?.delete()
        }
    }

    /** وصول للقاعدة للقراءة فقط للمقارنة — نفس المسار اللي شاشة النسخة الاحتياطية بتستخدمه. */
    private fun <T> withReadOnlySql(activity: Activity, block: (Sql?) -> T): T {
        val file = activity.getDatabasePath("almandoub-native.db")
        if (!file.exists()) return block(null)
        val handle = try {
            EncryptedDb.openReadOnlyHandle(activity, file)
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
