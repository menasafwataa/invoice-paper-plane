package com.almandoub.nativeapp

import android.content.Context
import com.almandoub.nativeapp.backup.BackupFile
import com.almandoub.nativeapp.backup.BackupLimits
import com.almandoub.nativeapp.backup.copyBounded
import java.io.File

/**
 * **فتح ملف نسخة احتياطية للاستيراد** — الملف بقى مشفّر، فكل مسار بيقرا منه لازم يعدّي من هنا.
 *
 * المسار القديم كان بيدي الملف زي ما هو لـ`importStaged` (اللي بيفك gzip). لو الملف مشفّر،
 * الفك بيرمي خطأ وبيبان كأن النسخة تالفة. [withPlain] بيدي الملف **بعد** فك التشفير (أو زي ما هو
 * لو قديم غير مشفّر)، وبيمسح النسخة المفكوكة بعده — بما فيها حالة الرجوع لنسخة الأمان.
 */
object BackupOpen {

    /**
     * **ملف جاي من مستند (content://)**: بيتنسخ لملف مؤقت بسقف حجم، وبعدها بيتعامل زي أي ملف
     * نسخة (مشفّر بيتفك، وقديم غير مشفّر بيتقرا زي ما هو). المؤقت بيتمسح دايمًا.
     */
    fun <T> withPlainStream(context: Context, input: java.io.InputStream, block: (File) -> T): T {
        val tmp = File(
            context.applicationContext.cacheDir,
            "almandoub-import-in-" + System.nanoTime() + ".json.gz",
        )
        try {
            tmp.outputStream().use { out ->
                input.copyBounded(out, com.almandoub.nativeapp.backup.BackupLimits.MAX_FILE_BYTES, "الملف")
            }
            return withPlain(tmp, block)
        } finally {
            try { tmp.delete() } catch (ignored: Throwable) {}
        }
    }

    fun <T> withPlain(file: File, block: (File) -> T): T {
        val plain = BackupFile.plainCopy(file)
        try {
            return block(plain)
        } finally {
            if (plain.absolutePath != file.absolutePath) {
                try { plain.delete() } catch (ignored: Throwable) {}
            }
        }
    }

    /**
     * **رجوع لنسخة الأمان** بعد استعادة فشلت: نفس اللي كان على الجهاز بيتحط مكان اللي نزل.
     * بيرجّع القاعدة الجاهزة عشان الشاشة تكمّل بيها.
     */
    fun rollback(context: Context, safety: File): BackupStore =
        withPlain(safety) { plain ->
            AndroidDb.importStaged(context, plain.inputStream())
            AndroidDb.get(context)
        }
}
