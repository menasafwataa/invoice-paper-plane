package com.almandoub.nativeapp.backup

import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.CipherInputStream
import javax.crypto.CipherOutputStream
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/**
 * **تشفير ملف النسخة الاحتياطية** — AES-256-GCM بمفتاح بيطلع من كلمة سر المستخدم (PBKDF2).
 *
 * ليه كده بالظبط:
 * - الملف بيتنقل على واتساب/درايف/فلاشة، وأي حد ياخده كان بيقراه كله (`gzip -d` وبس): أسماء
 *   العملاء وأرقامهم وأرصدتهم. بعد التشفير الملف من غير كلمة السر = بايتات مش مفهومة.
 * - **المفتاح مش على الجهاز**: بيتحسب من كلمة السر اللي المستخدم بيدخلها، فنسخة نُسخها على
 *   تليفون تاني بتتفك بنفس الكلمة. مفيش مفتاح محفوظ جنب الملف.
 * - كل ملف ليه **ملح عشوائي** و**IV عشوائي**، فنسختين بكلمة سر واحدة مش زي بعض.
 *
 * شكل الملف (٤٨ بايت رأس + قطع مشفّرة):
 * ```
 *  0   8   "ALMDBK1\n"      البصمة
 *  8   1   version = 2       (١ = الصيغة القديمة بقطعة واحدة، لسه بتتقرا)
 *  9   1   kdf = 1           PBKDF2-HMAC-SHA256
 * 10   4   iterations        big-endian
 * 14   1   saltLen = 16
 * 15   1   ivLen = 12
 * 16   4   chunkLen         حجم القطعة بالبايت (نسخة ٢ بس)
 * 20  16   salt
 * 36  12   IV أساسي
 * 48  ..   لكل قطعة: AES-256-GCM(القطعة) + tag 16 بايت
 * ```
 * **ليه قطع مش قطعة واحدة** (١ يناير ٢٠٢٧): التشفير بقطعة واحدة على ملف ٥٠ ميجا كان بياخد
 * ثواني في الفك (JCE بيجمّع المشفّر كله في الرام عشان يتحقق من الـtag). القطع بتخلي الذاكرة
 * محصورة والوقت خطّي وسريع، وكل قطعة ليها الـtag بتاعها ورقمها جوه الـAAD فما ينفعش ترتيب
 * القطع يتغيّر ولا قطعة تتشال.
 *
 * الرأس كله بيتحط كـ**AAD**، فأي عبث في رقم التكرارات أو الملح أو الـIV بيفشل التحقق بدل ما
 * يغيّر طريقة فك التشفير في صمت.
 */
object BackupCrypto {

    /** بصمة الملف المشفّر: ٨ بايت في أول الملف. */
    val MAGIC: ByteArray = byteArrayOf(
        'A'.code.toByte(), 'L'.code.toByte(), 'M'.code.toByte(), 'D'.code.toByte(),
        'B'.code.toByte(), 'K'.code.toByte(), '1'.code.toByte(), '\n'.code.toByte(),
    )

    /** النسخة الحالية اللي بنكتب بيها (قطع). النسخة ١ (قطعة واحدة) لسه بتتقرا. */
    const val VERSION = 2
    const val VERSION_SINGLE = 1
    const val KDF_PBKDF2_SHA256 = 1

    /**
     * عدد تكرارات PBKDF2. أعلى من ١٢٠ ألف اللي في رقم صاحب الحساب: النسخة الاحتياطية بتتفك مرة
     * كل فترة، فمفيش داعي للسرعة، والفرق على المهاجم كبير.
     */
    const val DEFAULT_ITERATIONS = 210_000

    /** أقل عدد تكرارات مقبول عند القراءة — ملف بيقول أقل من كده بيترفض. */
    const val MIN_ITERATIONS = 10_000

    /** أقصى عدد تكرارات مقبول — عشان ملف متعبّث ما يخلّيش الفك يعلّق التليفون. */
    const val MAX_ITERATIONS = 4_000_000

    const val SALT_BYTES = 16
    const val IV_BYTES = 12
    const val TAG_BITS = 128
    const val KEY_BITS = 256

    /** حجم القطعة الواحدة — ١ ميجا: الذاكرة محصورة والتشفير بيفضل سريع. */
    const val CHUNK_BYTES = 1 shl 20

    /** طول الرأس الكامل بالبايت (نسخة ٢). */
    const val HEADER_BYTES = 8 + 1 + 1 + 4 + 1 + 1 + 4 + SALT_BYTES + IV_BYTES

    /** طول رأس النسخة القديمة (٤٤ بايت، من غير حجم القطعة). */
    const val HEADER_BYTES_V1 = 8 + 1 + 1 + 4 + 1 + 1 + SALT_BYTES + IV_BYTES

    /** كلمة السر غلط، أو الملف اتعدّل/اتقطع. */
    class WrongPassword(message: String = "كلمة السر غلط — الملف ما اتفكّش") : Exception(message)

    /** الملف مش من الشكل ده أصلًا (بصمة غلط أو رأس ناقص). */
    class Damaged(message: String) : Exception(message)

    data class Header(
        val version: Int,
        val iterations: Int,
        val salt: ByteArray,
        val iv: ByteArray,
        /** حجم القطعة (نسخة ٢). */
        val chunkBytes: Int = CHUNK_BYTES,
        /** الرأس الخام — بيتحط كـAAD عند الفك. */
        val raw: ByteArray,
    )

    /** هل الملف ده مشفّر بالشكل ده؟ (بصمة ٨ بايت بس — مش بيفتح الملف كله.) */
    fun isEncrypted(file: File): Boolean = try {
        FileInputStream(file).use { input ->
            val head = ByteArray(MAGIC.size)
            var got = 0
            while (got < head.size) {
                val n = input.read(head, got, head.size - got)
                if (n <= 0) break
                got += n
            }
            got == head.size && sameBytes(head, MAGIC)
        }
    } catch (e: Throwable) {
        false
    }

    fun isEncrypted(head: ByteArray): Boolean =
        head.size >= MAGIC.size && sameBytes(head.copyOfRange(0, MAGIC.size), MAGIC)

    /** يشفّر [plain] في [out] بكلمة السر دي. الملف الناتج بيتفك على أي جهاز بنفس الكلمة. */
    fun encrypt(
        plain: File,
        out: File,
        password: String,
        iterations: Int = DEFAULT_ITERATIONS,
        chunkBytes: Int = CHUNK_BYTES,
    ) {
        require(password.isNotBlank()) { "كلمة السر فاضية — مفيش تشفير من غيرها" }
        require(iterations in MIN_ITERATIONS..MAX_ITERATIONS) { "عدد تكرارات غير مقبول: $iterations" }
        require(chunkBytes in 4096..(64 shl 20)) { "حجم قطعة غير مقبول: $chunkBytes" }
        val random = SecureRandom()
        val salt = ByteArray(SALT_BYTES).also { random.nextBytes(it) }
        val iv = ByteArray(IV_BYTES).also { random.nextBytes(it) }
        val header = buildHeader(iterations, salt, iv, chunkBytes)
        val key = derive(password, salt, iterations)

        FileInputStream(plain).use { input ->
            FileOutputStream(out).use { fos ->
                fos.write(header)
                val buffer = ByteArray(chunkBytes)
                var index = 0
                while (true) {
                    val n = readFully(input, buffer)
                    if (n <= 0) break
                    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                    cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(TAG_BITS, chunkIv(iv, index)))
                    cipher.updateAAD(header)
                    cipher.updateAAD(chunkIndexBytes(index))
                    fos.write(cipher.doFinal(buffer, 0, n))
                    index++
                }
                if (index == 0) {
                    // ملف فاضي: قطعة فاضية واحدة عشان الـtag يفضل موجود.
                    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                    cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(TAG_BITS, chunkIv(iv, 0)))
                    cipher.updateAAD(header)
                    cipher.updateAAD(chunkIndexBytes(0))
                    fos.write(cipher.doFinal(ByteArray(0)))
                }
            }
        }
    }

    /** يفك تشفير [enc] في [plain]. لو كلمة السر غلط، الملف الناتج بيتمسح وبيرمي [WrongPassword]. */
    fun decrypt(enc: File, plain: File, password: String) {
        try {
            FileInputStream(enc).use { input ->
                val header = readHeader(input)
                val key = derive(password, header.salt, header.iterations)
                FileOutputStream(plain).use { out ->
                    if (header.version == VERSION_SINGLE) {
                        decryptSingle(input, header, key, out)
                    } else {
                        decryptChunks(input, header, key, out)
                    }
                }
            }
            if (plain.length() <= 0L) throw WrongPassword()
        } catch (e: WrongPassword) {
            try { plain.delete() } catch (ignored: Throwable) {}
            throw e
        } catch (e: Throwable) {
            try { plain.delete() } catch (ignored: Throwable) {}
            throw WrongPassword()
        }
    }

    /** نسخة ٢: قطعة ورا قطعة. */
    private fun decryptChunks(input: InputStream, header: Header, key: SecretKeySpec, out: java.io.OutputStream) {
        val chunk = header.chunkBytes
        val sealed = chunk + TAG_BITS / 8
        val buffer = ByteArray(sealed)
        var index = 0
        while (true) {
            val n = readFully(input, buffer)
            if (n <= 0) break
            if (n < TAG_BITS / 8) throw WrongPassword()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, chunkIv(header.iv, index)))
            cipher.updateAAD(header.raw)
            cipher.updateAAD(chunkIndexBytes(index))
            out.write(cipher.doFinal(buffer, 0, n))
            index++
        }
        if (index == 0) throw WrongPassword()
    }

    /** نسخة ١ (القديمة): كل الملف بقطعة واحدة. */
    private fun decryptSingle(input: InputStream, header: Header, key: SecretKeySpec, out: java.io.OutputStream) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, header.iv))
        cipher.updateAAD(header.raw)
        CipherInputStream(input, cipher).use { cis -> cis.copyTo(out, 1 shl 16) }
    }

    /** يقرا الرأس من غير ما يفك أي حاجة — للفحص والتشخيص. */
    fun readHeader(file: File): Header = FileInputStream(file).use { readHeader(it) }

    fun readHeader(input: InputStream): Header {
        val head = ByteArray(HEADER_BYTES)
        var got = 0
        while (got < head.size) {
            val n = input.read(head, got, head.size - got)
            if (n <= 0) break
            got += n
        }
        if (got < HEADER_BYTES_V1) throw Damaged("الملف مشفّر بس رأسه ناقص — الملف مقطوع")
        if (!sameBytes(head.copyOfRange(0, MAGIC.size), MAGIC)) {
            throw Damaged("الملف مش من الشكل المشفّر")
        }
        val version = head[8].toInt() and 0xFF
        if (version != VERSION && version != VERSION_SINGLE) {
            throw Damaged("الملف مشفّر بنسخة $version — البرنامج ده بيفك نسخة $VERSION")
        }
        val kdf = head[9].toInt() and 0xFF
        if (kdf != KDF_PBKDF2_SHA256) throw Damaged("طريقة اشتقاق المفتاح ($kdf) مش معروفة")
        val iterations = ((head[10].toInt() and 0xFF) shl 24) or
            ((head[11].toInt() and 0xFF) shl 16) or
            ((head[12].toInt() and 0xFF) shl 8) or
            (head[13].toInt() and 0xFF)
        if (iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
            throw Damaged("عدد التكرارات في الملف ($iterations) بره المدى المقبول")
        }
        val saltLen = head[14].toInt() and 0xFF
        val ivLen = head[15].toInt() and 0xFF
        if (saltLen != SALT_BYTES || ivLen != IV_BYTES) {
            throw Damaged("أطوال الملح/الـIV في الملف مش متوقعة")
        }
        if (version == VERSION_SINGLE) {
            if (got < HEADER_BYTES_V1) throw Damaged("الملف مشفّر بس رأسه ناقص — الملف مقطوع")
            val salt = head.copyOfRange(16, 16 + SALT_BYTES)
            val iv = head.copyOfRange(16 + SALT_BYTES, HEADER_BYTES_V1)
            return Header(version, iterations, salt, iv, 0, head.copyOfRange(0, HEADER_BYTES_V1))
        }
        val chunkBytes = ((head[16].toInt() and 0xFF) shl 24) or
            ((head[17].toInt() and 0xFF) shl 16) or
            ((head[18].toInt() and 0xFF) shl 8) or
            (head[19].toInt() and 0xFF)
        if (chunkBytes !in 4096..(64 shl 20)) throw Damaged("حجم القطعة في الملف ($chunkBytes) مش مقبول")
        val salt = head.copyOfRange(20, 20 + SALT_BYTES)
        val iv = head.copyOfRange(20 + SALT_BYTES, HEADER_BYTES)
        return Header(version, iterations, salt, iv, chunkBytes, head)
    }

    private fun buildHeader(iterations: Int, salt: ByteArray, iv: ByteArray, chunkBytes: Int): ByteArray {
        val head = ByteArray(HEADER_BYTES)
        System.arraycopy(MAGIC, 0, head, 0, MAGIC.size)
        head[8] = VERSION.toByte()
        head[9] = KDF_PBKDF2_SHA256.toByte()
        head[10] = ((iterations ushr 24) and 0xFF).toByte()
        head[11] = ((iterations ushr 16) and 0xFF).toByte()
        head[12] = ((iterations ushr 8) and 0xFF).toByte()
        head[13] = (iterations and 0xFF).toByte()
        head[14] = SALT_BYTES.toByte()
        head[15] = IV_BYTES.toByte()
        head[16] = ((chunkBytes ushr 24) and 0xFF).toByte()
        head[17] = ((chunkBytes ushr 16) and 0xFF).toByte()
        head[18] = ((chunkBytes ushr 8) and 0xFF).toByte()
        head[19] = (chunkBytes and 0xFF).toByte()
        System.arraycopy(salt, 0, head, 20, SALT_BYTES)
        System.arraycopy(iv, 0, head, 20 + SALT_BYTES, IV_BYTES)
        return head
    }

    /** IV القطعة: أول ٨ بايت من الـIV الأساسي + رقم القطعة (٣٢ بت). */
    private fun chunkIv(base: ByteArray, index: Int): ByteArray {
        val iv = ByteArray(IV_BYTES)
        System.arraycopy(base, 0, iv, 0, IV_BYTES - 4)
        iv[IV_BYTES - 4] = ((index ushr 24) and 0xFF).toByte()
        iv[IV_BYTES - 3] = ((index ushr 16) and 0xFF).toByte()
        iv[IV_BYTES - 2] = ((index ushr 8) and 0xFF).toByte()
        iv[IV_BYTES - 1] = (index and 0xFF).toByte()
        return iv
    }

    /** رقم القطعة كـAAD — ترتيب القطع أو شيل قطعة بيفشل التحقق. */
    private fun chunkIndexBytes(index: Int): ByteArray = byteArrayOf(
        ((index ushr 24) and 0xFF).toByte(),
        ((index ushr 16) and 0xFF).toByte(),
        ((index ushr 8) and 0xFF).toByte(),
        (index and 0xFF).toByte(),
    )

    private fun readFully(input: InputStream, buffer: ByteArray): Int {
        var got = 0
        while (got < buffer.size) {
            val n = input.read(buffer, got, buffer.size - got)
            if (n <= 0) break
            got += n
        }
        return got
    }

    /** مفتاح AES من كلمة السر (PBKDF2-HMAC-SHA256). */
    fun derive(password: String, salt: ByteArray, iterations: Int): SecretKeySpec {
        val spec = PBEKeySpec(password.toCharArray(), salt, iterations, KEY_BITS)
        val encoded = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
            .generateSecret(spec)
            .encoded
        return SecretKeySpec(encoded, "AES")
    }

    private fun sameBytes(a: ByteArray, b: ByteArray): Boolean {
        if (a.size != b.size) return false
        var diff = 0
        for (i in a.indices) diff = diff or (a[i].toInt() xor b[i].toInt())
        return diff == 0
    }
}
