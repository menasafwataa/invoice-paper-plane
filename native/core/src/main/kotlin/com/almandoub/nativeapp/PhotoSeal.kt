package com.almandoub.nativeapp

import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * **تشفير صور المستندات على القرص** (٢ يناير ٢٠٢٧).
 *
 * ليه: القاعدة مشفّرة (SQLCipher) والنسخ AES-GCM، لكن صور الفواتير نفسها كانت ملفات JPEG خام
 * في مجلد التطبيق — نفس بيانات العميل بحماية أقل. اللي بياخد بيانات التطبيق (جهاز مفتوح، نسخة
 * من الـdata، أو ثغرة تانية) بياخد الصور مقروءة على طول.
 *
 * الشكل على القرص: `ALM1` + ١٢ بايت IV + نص مشفّر + tag (AES-GCM). الصور القديمة (اللي بتبدأ
 * بـJPEG/PNG) بتتقرا زي ما هي وبتتشفّر مرة واحدة عند أول تشغيل ([Photos.sealExisting]).
 *
 * المفتاح **مشتق من مفتاح القاعدة** اللي في Android Keystore، مش مخزّن في الكود ولا في الـprefs.
 */
interface PhotoSeal {

    /** بيشفّر بايتات الصورة. `null` = مفيش تشفير متاح (ما ينفعش نكتبها خام). */
    fun seal(plain: ByteArray): ByteArray?

    /** بيفك التشفير. `null` = المفتاح مش مطابق أو الملف اتعبث فيه. */
    fun open(stored: ByteArray): ByteArray?
}

/** من غير تشفير — للتستات بس، أو لو التطبيق ما حطّش مزوّد مفتاح. */
object PlainPhotoSeal : PhotoSeal {
    override fun seal(plain: ByteArray): ByteArray = plain
    override fun open(stored: ByteArray): ByteArray = stored
}

/** **AES-GCM بمفتاح مشتق من مفتاح القاعدة** — IV عشوائي لكل صورة. */
class AesGcmPhotoSeal(private val key: ByteArray) : PhotoSeal {

    companion object {
        /** علامة الملف المشفّر: `ALM1`. */
        val MAGIC = byteArrayOf(0x41, 0x4C, 0x4D, 0x31)

        const val IV_BYTES = 12
        const val TAG_BITS = 128

        /** الملف ده مشفّر؟ (بالبصمة، مش بالامتداد). */
        fun looksSealed(stored: ByteArray): Boolean {
            if (stored.size <= MAGIC.size + IV_BYTES) return false
            for (i in MAGIC.indices) if (stored[i] != MAGIC[i]) return false
            return true
        }

        /**
         * مفتاح الصور من مفتاح القاعدة — SHA-256 بفاصل نطاق، فمفتاح القاعدة ومفتاح الصور
         * مش نفس البايتات (مفتاح القاعدة بيتستخدم في SQLCipher، والصورة في AES-GCM).
         */
        fun keyFrom(passphrase: String): ByteArray =
            MessageDigest.getInstance("SHA-256")
                .digest(("almandoub-photos-v1:" + passphrase).toByteArray(Charsets.UTF_8))
    }

    override fun seal(plain: ByteArray): ByteArray? = try {
        val iv = ByteArray(IV_BYTES)
        SecureRandom().nextBytes(iv)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, iv))
        val body = cipher.doFinal(plain)
        val out = ByteArray(MAGIC.size + IV_BYTES + body.size)
        System.arraycopy(MAGIC, 0, out, 0, MAGIC.size)
        System.arraycopy(iv, 0, out, MAGIC.size, IV_BYTES)
        System.arraycopy(body, 0, out, MAGIC.size + IV_BYTES, body.size)
        out
    } catch (e: Throwable) {
        null
    }

    override fun open(stored: ByteArray): ByteArray? = try {
        if (!looksSealed(stored)) {
            null
        } else {
            val iv = stored.copyOfRange(MAGIC.size, MAGIC.size + IV_BYTES)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, iv))
            cipher.doFinal(stored, MAGIC.size + IV_BYTES, stored.size - MAGIC.size - IV_BYTES)
        }
    } catch (e: Throwable) {
        // مفتاح تاني أو بايت اتغيّر — ما بنرجّعش صورة بايظة.
        null
    }
}
