package com.almandoub.nativeapp

import android.content.Context
import java.io.File

/**
 * **المجلد الوحيد اللي بيتشارك منه** — `cache/share/`.
 *
 * قبل كده `FileProvider` كان بيشارك **كل** الكاش و**كل** مجلد ملفات التطبيق، والكاش فيه نسخ كاملة
 * من القاعدة والنسخ الاحتياطية. يعني أي تطبيق بياخد ملف من البرنامج كان بيقدر يطلب أي ملف تاني
 * من نفس المجلد لو الرابط وصله.
 *
 * دلوقتي: الملفات اللي بتتشارك بتتنسخ في `share/` الأول (ومفيش حاجة تانية هناك)، والـprovider
 * بيشارك المجلد ده بس. الملفات دي بتتمسح بعد المشاركة أو بالتنظيف الدوري في [TempFiles].
 */
object ShareCache {

    const val DIR = "share"

    fun dir(ctx: Context): File =
        File(ctx.applicationContext.cacheDir, DIR).also { if (!it.exists()) it.mkdirs() }

    /**
     * بينقل [file] لمجلد المشاركة ويرجّع المسار الجديد. لو الملف أصلًا هناك بيرجّعه زي ما هو.
     */
    fun stage(ctx: Context, file: File): File {
        val target = dir(ctx)
        if (file.parentFile?.canonicalPath == target.canonicalPath) return file
        val safe = file.name.replace(Regex("""[\\/:*?"<>|\n\r\t]"""), "-").ifBlank { "file" }
        val out = File(target, safe)
        return try {
            file.copyTo(out, overwrite = true)
            try { file.delete() } catch (ignored: Throwable) {}
            out
        } catch (e: Throwable) {
            // لو النسخ فشل (مساحة مثلًا) بنشارك الملف زي ما هو — أحسن من مفيش مشاركة.
            file
        }
    }

    /** يمسح كل الملفات المتشاركة (بتتنادى بعد ما المشاركة تخلص، وفي التنظيف الدوري). */
    fun sweep(ctx: Context) {
        try {
            dir(ctx).listFiles()?.forEach { f -> try { f.delete() } catch (ignored: Throwable) {} }
        } catch (ignored: Throwable) {}
    }
}
