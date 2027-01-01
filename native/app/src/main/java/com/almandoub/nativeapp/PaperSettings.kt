package com.almandoub.nativeapp

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import java.io.File
import java.io.FileOutputStream

/**
 * **قالب الورق على الجهاز**: الترتيب والإظهار وحجم الخط والمحاذاة، وكمان العنوان واللوجو.
 *
 * محفوظ في نفس `SharedPreferences` بتاعة اسم المحل (بره قاعدة البيانات) — فما بيتمسحش مع
 * تغيير شكل القاعدة، وبيتبعت لكل ورقة من مكان واحد ([ctx]).
 */
object PaperSettings {
    private const val PREFS = "almandoub-native-prefs"
    private const val KEY_TEMPLATE = "paper_template"
    private const val KEY_ADDRESS = "store_address"
    private const val KEY_LOGO = "store_logo_path"

    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun template(ctx: Context): PaperTemplate =
        PaperTemplate.decode(prefs(ctx).getString(KEY_TEMPLATE, null))

    fun saveTemplate(ctx: Context, t: PaperTemplate) {
        prefs(ctx).edit().putString(KEY_TEMPLATE, t.encode()).apply()
    }

    fun address(ctx: Context): String = prefs(ctx).getString(KEY_ADDRESS, "") ?: ""

    fun setAddress(ctx: Context, value: String) {
        prefs(ctx).edit().putString(KEY_ADDRESS, value.trim()).apply()
    }

    fun logoPath(ctx: Context): String? = prefs(ctx).getString(KEY_LOGO, null)?.takeIf { File(it).exists() }

    fun setLogo(ctx: Context, path: String?) {
        prefs(ctx).edit().putString(KEY_LOGO, path).apply()
    }

    /**
     * **اللوجو للورقة**: الملف بيتصغّر ويتحوّل data URI — الـWebView بيطبع من نص واحد،
     * فمفيش ملفات بتتقرا وقت الطباعة ولا صور بتضيع.
     */
    fun logoDataUri(ctx: Context): String? {
        val path = logoPath(ctx) ?: return null
        return try {
            val bytes = File(path).readBytes()
            val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
            val maxSide = 360
            val scale = Math.min(1.0, maxSide.toDouble() / Math.max(bmp.width, bmp.height))
            val out = if (scale < 1.0) {
                Bitmap.createScaledBitmap(bmp, (bmp.width * scale).toInt().coerceAtLeast(1), (bmp.height * scale).toInt().coerceAtLeast(1), true)
            } else bmp
            val bos = java.io.ByteArrayOutputStream()
            out.compress(Bitmap.CompressFormat.PNG, 100, bos)
            "data:image/png;base64," + Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP)
        } catch (e: Throwable) {
            null
        }
    }

    /** نسخة الملف المختار في مجلد التطبيق — الصورة الأصلية مش بتتقري بعد كده. */
    fun importLogo(ctx: Context, source: android.net.Uri): String? {
        return try {
            val input = ctx.contentResolver.openInputStream(source) ?: return null
            val target = File(ctx.filesDir, "store-logo.png")
            input.use { ins -> FileOutputStream(target).use { outs -> ins.copyTo(outs) } }
            target.path
        } catch (e: Throwable) {
            null
        }
    }

    /** السياق اللي كل ورقة بتترسم بيه — مصدر واحد للقالب واللوجو والعنوان. */
    fun ctx(ctx: Context, partyPhone: String = ""): Paper.Ctx = Paper.Ctx(
        storeName = StoreInfo.name(ctx),
        storePhone = StoreInfo.phone(ctx),
        storeAddress = address(ctx),
        logoDataUri = logoDataUri(ctx),
        partyPhone = partyPhone,
        template = template(ctx),
    )
}
