package com.almandoub.nativeapp

import android.content.Context

/**
 * **مفتاح صور المستندات على الجهاز** (٢ يناير ٢٠٢٧).
 *
 * المفتاح **مشتق من مفتاح القاعدة** اللي في Android Keystore (`EncryptedDb.passphrase`) — مش
 * مخزّن في الكود ولا في الـprefs ولا في الريبو. يعني اللي معاه ملفات التطبيق بس مش قادر يفتح
 * الصور، زي ما مش قادر يفتح القاعدة.
 *
 * المفتاح بيتحسب **مرة واحدة** وبيتكاش: أول استخدام بيلمس الـKeystore (بطيء)، وبعده صفر.
 */
object PhotoKey {

    @Volatile
    private var cached: PhotoSeal? = null

    private val lock = Any()

    /** مفتاح الصور، أو `null` لو الـKeystore مش متاح (وقتها القاعدة نفسها مش هتفتح). */
    fun seal(ctx: Context): PhotoSeal? {
        cached?.let { return it }
        synchronized(lock) {
            cached?.let { return it }
            return try {
                val pass = EncryptedDb.passphrase(ctx.applicationContext)
                AesGcmPhotoSeal(AesGcmPhotoSeal.keyFrom(pass)).also { cached = it }
            } catch (e: Throwable) {
                null
            }
        }
    }
}
