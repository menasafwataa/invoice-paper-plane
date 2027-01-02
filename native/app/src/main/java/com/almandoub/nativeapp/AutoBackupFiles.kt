package com.almandoub.nativeapp

import android.content.Context
import java.io.File

/**
 * **النسخة التلقائية اليومية جوه التخزين الخاص بالتطبيق** — القرار النهائي بتاع مينا (٢ يناير
 * ٢٠٢٧، بعد ما رفض كلمة السر وMediaStore).
 *
 * ليه كده: النسخة دي عشان **شغل النهاردة ما يضيعش** لو البرنامج اتقفل أو حصلت مشكلة على الجهاز.
 * مفيش صلاحيات تخزين، مفيش كلمة سر، مفيش تشفير — بتشتغل لوحدها من أول يوم.
 *
 * **واللي لازم يبان للمستخدم**: النسخة دي **بتروح مع التطبيق** لو اتشال أو التليفون ضاع — عشان
 * كده فيه **تنبيه مرة في الأسبوع** يقول «خد نسخة على درايف أو واتساب» بزرار واحد. النسخة اللي
 * على درايف هي اللي بترجّع الشغل بعد إعادة التركيب.
 *
 * الأسماء والقاعدة (مرة في اليوم، آخر ٧، ومفيش مساس بأي ملف تاني) في [AutoBackup] في الـcore.
 */
object AutoBackupFiles {

    private const val PREF = "almandoub-native-prefs"
    private const val KEY_LAST = "auto_backup_last_day"
    private const val KEY_LAST_ERROR = "auto_backup_last_error"

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences(PREF, Context.MODE_PRIVATE)

    /** مجلد النسخ التلقائية جوه التخزين الخاص بالتطبيق. */
    fun folder(ctx: Context): File =
        File(ctx.applicationContext.filesDir, "auto-backups").apply { mkdirs() }

    /**
     * **آخر فشل** (ob-96): قبل كده `runIfDue` بترجّع نص السبب واللي بيناديها بيرميه في
     * `catch (ignored)`. يعني لو المساحة امتلت، مينا يعرف يوم ما يحتاج النسخة. دلوقتي السبب
     * بيتحفظ وبيتعرض في شاشة النسخة، وبيتمسح أول نجاح.
     */
    fun lastError(ctx: Context): String? = prefs(ctx).getString(KEY_LAST_ERROR, null)

    /** آخر يوم اتعملت فيه نسخة تلقائية (`null` = ولا مرة). */
    fun lastDay(ctx: Context): String? = prefs(ctx).getString(KEY_LAST, null)

    private fun markDone(ctx: Context, day: String) {
        prefs(ctx).edit().putString(KEY_LAST, day).apply()
    }

    /** الملفات الموجودة حاليًا. */
    fun existing(ctx: Context): List<File> = try {
        folder(ctx).listFiles()?.toList() ?: emptyList()
    } catch (e: Throwable) {
        emptyList()
    }

    /**
     * **بتعمل نسخة النهاردة لو لسه ما اتعملتش.** بترجّع `null` لو تمام أو مفيش داعي، أو نص
     * السبب لو فشلت (الشاشة بتعرضه زي ما هو).
     */
    fun runIfDue(ctx: Context, db: BackupStore, today: String): String? {
        if (!AutoBackup.due(lastDay(ctx), today)) return null
        val dir = folder(ctx)
        val target = File(dir, AutoBackup.fileName(today))
        val part = File(dir, AutoBackup.fileName(today) + ".part")
        return try {
            part.outputStream().buffered(1 shl 16).use { db.exportBackup(it) }
            if (target.exists()) target.delete()
            if (!part.renameTo(target)) {
                part.delete()
                throw IllegalStateException("مش قادر أحفظ ملف النسخة")
            }
            // **الأقدم بس**: أسماء النسخ التلقائية اللي البرنامج عملها — أي ملف تاني ما بيتلمسش.
            val gone = AutoBackup.prune(existing(ctx).map { it.name })
            for (name in gone) {
                try { File(dir, name).delete() } catch (ignored: Throwable) {}
            }
            markDone(ctx, today)
            prefs(ctx).edit().remove(KEY_LAST_ERROR).apply()
            null
        } catch (e: Throwable) {
            try { part.delete() } catch (ignored: Throwable) {}
            android.util.Log.e("AlMandoub", "النسخة التلقائية فشلت", e)
            CrashLog.record(ctx, "error", "النسخة التلقائية فشلت: " + e.message, e.stackTraceToString())
            ("النسخة التلقائية ما اتعملتش: " + (e.message ?: "سبب غير معروف")).also {
                prefs(ctx).edit().putString(KEY_LAST_ERROR, it).apply()
            }
        }
    }

    /** اللي بيتعرض في الشاشة: «آخر نسخة: ٢٠٢٧-٠١-٠٢» أو «لسه ما اتعملتش». */
    fun lastBackupLabel(ctx: Context): String = lastDay(ctx) ?: "لسه ما اتعملتش"

    /** فيه تنبيه أسبوعي مستحق؟ (آخر نسخة يدوية/مشاركة أقدم من ٧ أيام) */
    fun weeklyReminderDue(ctx: Context, today: String): Boolean {
        val last = lastDay(ctx) ?: return true
        val a = runCatching { java.time.LocalDate.parse(last) }.getOrNull() ?: return true
        val b = runCatching { java.time.LocalDate.parse(today) }.getOrNull() ?: return false
        return java.time.temporal.ChronoUnit.DAYS.between(a, b) >= 7
    }
}
