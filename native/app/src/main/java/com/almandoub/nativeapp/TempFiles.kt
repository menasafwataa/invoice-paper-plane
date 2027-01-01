package com.almandoub.nativeapp

import android.content.Context
import java.io.File

/**
 * **تنظيف الملفات المؤقتة** — الكاش كان بيحتفظ بنسخ كاملة من البيانات ومحدش بيمسحها.
 *
 * اللي بيتجمّع في `cache/` لوحده:
 * - **نسخة أمان** قبل أي استعادة أو استيراد (`almandoub-before-restore-*`) — ملف فيه كل العملاء
 *   والأرصدة، ومسار النجاح ما كانش بيمسحه.
 * - ملف الاستعادة اللي اتنسخ من الملف اللي المستخدم اختاره.
 * - ملفات Excel بعد ما المستخدم يحفظها.
 * - قواعد مستوردة كاملة (`hafez-in-*.db`) ونسخة قياس السرعة.
 * - نسخ احتياطية كاملة للقاعدة من `AndroidDb.reset()` (`.backup-<تاريخ>`) في مجلد القواعد.
 *
 * التنظيف بيتم **عند بدء التشغيل** (في [AlmandoubApp]) على خيط منفصل، وبيسيب أحدث نسخ قليلة عشان
 * ما نكسرش حاجة لسه شغالة.
 */
object TempFiles {

    /** أي ملف مؤقت أقدم من كده بيتمسح. ساعات قليلة تكفي أي عملية جارية. */
    const val MAX_AGE_MS = 6L * 60 * 60 * 1000

    /** عدد نسخ القاعدة اللي بنسيبها من `AndroidDb.reset()`. */
    const val KEEP_DB_BACKUPS = 2

    private val CACHE_PREFIXES = listOf(
        "almandoub-",       // نسخ، استعادة، أمان، PDF مؤقت، ملفات فك التشفير
        "hafez-in-",        // قاعدة «احفظ الفواتير» المنسوخة
        "hafez-import",     // ملف الاستيراد الوسيط
        "speed-copy",       // نسخة قياس السرعة
    )

    fun sweepAsync(ctx: Context) {
        val app = ctx.applicationContext
        try {
            Thread { sweep(app) }.apply { name = "temp-sweep"; isDaemon = true }.start()
        } catch (e: Throwable) {
            // مفيش داعي نوقف البرنامج لو الخيط ما اشتغلش.
        }
    }

    fun sweep(ctx: Context) {
        val app = ctx.applicationContext
        try { sweepCache(app.cacheDir) } catch (ignored: Throwable) {}
        try { pruneDbBackups(app) } catch (ignored: Throwable) {}
    }

    /** يمسح ملفات الكاش المؤقتة الأقدم من [MAX_AGE_MS]. */
    fun sweepCache(cacheDir: File?) {
        val dir = cacheDir ?: return
        val now = System.currentTimeMillis()
        val files = dir.listFiles() ?: return
        for (f in files) {
            try {
                if (f.isDirectory) {
                    // مجلد Excel: الملفات جوّاه بتتمسح بعد الحفظ، والباقي بيتشال بالعمر.
                    if (f.name == "excel" || f.name == "share") {
                        f.listFiles()?.forEach { inner -> deleteIfOld(inner, now) }
                    }
                    continue
                }
                if (!f.name.startsWith("almandoub-") && CACHE_PREFIXES.none { f.name.startsWith(it) }) continue
                deleteIfOld(f, now)
            } catch (ignored: Throwable) {}
        }
    }

    private fun deleteIfOld(f: File, now: Long) {
        try {
            if (f.isFile && now - f.lastModified() > MAX_AGE_MS) f.delete()
        } catch (ignored: Throwable) {}
    }

    /**
     * **نسخ القاعدة**: `AndroidDb.reset()` بيسيب `.backup-<تاريخ>` جنب القاعدة قبل أي مسح — وده
     * ملف كامل فيه كل البيانات. بنسيب أحدث [KEEP_DB_BACKUPS] ونمسح الباقي، وبنشيل ملفات
     * الاستيراد الوسيطة (`-import` · `-old`) القديمة.
     */
    fun pruneDbBackups(ctx: Context) {
        val db = ctx.applicationContext.getDatabasePath(DB_NAME)
        val dir = db.parentFile ?: return
        val files = dir.listFiles() ?: return
        val backups = files.filter { it.isFile && it.name.startsWith(DB_NAME + ".backup-") }
            .sortedByDescending { it.lastModified() }
        for (old in backups.drop(KEEP_DB_BACKUPS)) {
            try { old.delete() } catch (ignored: Throwable) {}
        }
        val now = System.currentTimeMillis()
        for (f in files) {
            if (!f.isFile) continue
            val staging = f.name.startsWith(DB_NAME + "-import") || f.name.startsWith(DB_NAME + "-old") ||
                f.name.startsWith(DB_NAME + "-enc")
            if (staging && now - f.lastModified() > MAX_AGE_MS) {
                try { f.delete() } catch (ignored: Throwable) {}
            }
        }
    }

    /** اسم قاعدة التطبيق — نفس [AndroidDb] (`NAME` هناك خاص، فالاسم مكتوب هنا صريح). */
    const val DB_NAME = "almandoub-native.db"
}
