package com.almandoub.nativeapp.printing

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import java.io.File

/**
 * **لوجو المحل على الجهاز** — بايتات الصورة محفوظة في ملف جوه التطبيق، مش لينك.
 *
 * نفس قاعدة الويب (`logo-store.ts`): الطابعة بتطبع نقط، والرسم على التليفون محتاج الصورة نفسها
 * موجودة، ولينك على النت بيختفي من الورقة أول ما يبقى مفيش نت — واللوجو بالظبط اللي المحل عايزه
 * فوق كل إيصال.
 */
object LogoStore {

    private const val FILE = "print-logo.png"

    private fun file(ctx: Context): File = File(ctx.filesDir, FILE)

    fun has(ctx: Context): Boolean = file(ctx).exists()

    fun clear(ctx: Context) {
        try {
            file(ctx).delete()
        } catch (ignored: Throwable) {
        }
    }

    /** يحفظ الصورة اللي المندوب اختارها، ويرجّع false لو الملف مش صورة مقروءة. */
    fun save(ctx: Context, uri: Uri): Boolean {
        return try {
            val input = ctx.contentResolver.openInputStream(uri) ?: return false
            input.use { stream ->
                val temp = File(ctx.filesDir, "$FILE.tmp")
                temp.outputStream().use { out -> stream.copyTo(out) }
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeFile(temp.absolutePath, bounds)
                if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
                    temp.delete()
                    return false
                }
                val target = file(ctx)
                if (target.exists()) target.delete()
                temp.renameTo(target)
            }
            true
        } catch (e: Throwable) {
            false
        }
    }

    /** اللوجو جاهز للرسم، وبأقل ذاكرة ممكنة (أقصى عرض ٥٧٦ نقطة). */
    fun load(ctx: Context, maxWidth: Int = 576): Bitmap? {
        val f = file(ctx)
        if (!f.exists()) return null
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(f.absolutePath, bounds)
            if (bounds.outWidth <= 0) return null
            var sample = 1
            while (bounds.outWidth / sample > maxWidth * 2) sample *= 2
            val opts = BitmapFactory.Options().apply { inSampleSize = sample }
            BitmapFactory.decodeFile(f.absolutePath, opts)
        } catch (e: Throwable) {
            null
        }
    }
}
