package com.almandoub.nativeapp.backup

import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream

/**
 * **ملف النسخة الاحتياطية نفسه**: قراءة أرقامه وبيانه في فتحة واحدة، وكتابة البيان جواه.
 *
 * صيغة الملف هي نفسها اللي البرنامج بيصدّرها (`{ "invoices": [...], "_meta": {...} }` مضغوط
 * بـgzip)، والزيادة الوحيدة إن `_meta` جواها مفتاح `manifest` فيه أرقام الملف.
 *
 * **ليه جوه `_meta` مش مفتاح جديد لوحده**: أي نسخة قديمة من البرنامج (الويب أو الـnative) بتقرا
 * كل مفتاح مش `_meta`/`_pending` على إنه جدول، فمفتاح جديد كان هيوقف الاستيراد عندها
 * («متوقع '[' ولقى '{'»). `_meta` معروفة ومتجاهَل فيها أي حاجة مش مفهومة، فالملف بيفضل مقروء
 * في النسختين.
 */
object BackupFile {

    data class Read(
        val numbers: BackupNumbers.Numbers,
        val manifest: BackupManifest?,
        val ms: Long,
        val appSettings: JSONObject? = null,
        /** `_meta.complete` — البرنامج القديم بيكتب `false` لما الملف يطلع ناقص. */
        val complete: Boolean? = null,
        /** `_meta.missing` — الجداول اللي البرنامج القديم قال إنها ناقصة. */
        val missing: List<String> = emptyList(),
    )

    /**
     * **الملف مشفّر ومحتاج كلمة سر** — مش «ملف تالف». الشاشة لازم تسأل المستخدم الكلمة، مش
     * تقول إن الملف بايظ.
     */
    class PasswordRequired(val encrypted: Boolean = true) :
        Exception("النسخة الاحتياطية دي مشفّرة — محتاجة كلمة السر اللي اتكتبت وقت ما اتعملت")

    fun read(file: File): Read = read(file, BackupPassword.resolve())

    /**
     * قراءة ملف نسخة: لو مشفّر بيتفك الأول (بكلمة السر) في ملف مؤقت، وبعدها بيقرا عادي.
     * الملفات القديمة غير المشفّرة بتتقرا زي ما هي — من غير أي خطوة زيادة.
     */
    fun read(file: File, password: String?): Read {
        val plain = plainCopy(file, password)
        try {
            return FileInputStream(plain).use { read(it) }
        } finally {
            if (plain.absolutePath != file.absolutePath) {
                try { plain.delete() } catch (ignored: Throwable) {}
            }
        }
    }

    /**
     * **نسخة مقروءة (gzip) من ملف النسخة**: الملف المشفّر بيتفك في ملف مؤقت، وغير المشفّر بيرجع
     * زي ما هو. اللي بينادي مسؤول يمسح الملف المؤقت لو اتغيّر — [read] بتعمل ده لوحدها، ومسارات
     * الاستيراد/الرجوع بتستخدمها في التطبيق.
     */
    fun plainCopy(file: File, password: String? = BackupPassword.resolve()): File {
        if (!BackupCrypto.isEncrypted(file)) return file
        if (password.isNullOrEmpty()) throw PasswordRequired()
        val plain = plainTempFor(file)
        BackupCrypto.decrypt(file, plain, password)
        return plain
    }

    fun read(input: InputStream): Read {
        val started = System.currentTimeMillis()
        var manifest: BackupManifest? = null
        var appSettings: JSONObject? = null
        var complete: Boolean? = null
        var missing: List<String> = emptyList()
        val numbers = BackupNumbers.fromStream(input) { name, value ->
            if (value !is JSONObject) return@fromStream
            when (name) {
                "_meta" -> {
                    manifest = BackupManifest.fromJson(value.optJSONObject(BackupManifest.KEY))
                    appSettings = value.optJSONObject("app_settings")
                    if (value.has("complete")) complete = value.optBoolean("complete", true)
                    val miss = value.optJSONArray("missing")
                    if (miss != null) {
                        val list = ArrayList<String>()
                        for (i in 0 until miss.length()) miss.optString(i)?.takeIf { it.isNotBlank() }?.let { list.add(it) }
                        missing = list
                    }
                }
                // ملفات كتبتها نسخة وسيطة من نفس الشغل: البيان كان مفتاح لوحده.
                BackupManifest.LEGACY_KEY -> manifest = BackupManifest.fromJson(value)
            }
        }
        return Read(numbers, manifest, System.currentTimeMillis() - started, appSettings, complete, missing)
    }

    /** ملف مؤقت جنب الملف الأصلي (كاش التطبيق وقت الاستعادة) — بيتمسح دايمًا بعد الاستخدام. */
    private fun plainTempFor(file: File): File {
        val dir = file.absoluteFile.parentFile ?: File(System.getProperty("java.io.tmpdir") ?: ".")
        val tmp = File.createTempFile("almandoub-plain-", ".json.gz", dir)
        tmp.deleteOnExit()
        return tmp
    }

    /**
     * **كتابة النسخة النهائية**: الجسم بيتفك، والبيان بيتحط جوه `_meta`، والناتج بيتضغط على [out].
     * الجسم بيتقرا بالبث (مفيش تحميل للـ10 آلاف فاتورة في الرام)، والبيان بيتحسب من قراءة مستقلة
     * للجسم، فمستحيل البيان يوصف حاجة غير اللي في الملف.
     *
     * **التشفير** (١ يناير ٢٠٢٧): لو فيه كلمة سر ([BackupPassword.resolve] افتراضيًا) الملف المضغوط
     * بيتشفّر AES-GCM قبل ما يتسلّم — والملف اللي بيتكتب في [out] مافيهوش أي نص مقروء.
     * الكلمة بتتحدد من الشاشة أو من المحفوظ على الجهاز، وبتتفك على أي تليفون تاني بنفس الكلمة.
     */
    fun withManifest(
        bodyGz: File,
        out: File,
        manifest: BackupManifest,
        password: String? = BackupPassword.resolve(),
    ): Long {
        val started = System.currentTimeMillis()
        val gz = if (password.isNullOrEmpty()) out else tempSibling(out, "gz")
        try {
            writeGz(bodyGz, gz, manifest)
            if (!password.isNullOrEmpty()) {
                BackupCrypto.encrypt(gz, out, password)
            }
            return System.currentTimeMillis() - started
        } finally {
            if (gz != out) try { gz.delete() } catch (ignored: Throwable) {}
        }
    }

    private fun tempSibling(out: File, kind: String): File {
        val dir = out.absoluteFile.parentFile ?: File(System.getProperty("java.io.tmpdir") ?: ".")
        return File.createTempFile("almandoub-" + out.name + "-", "." + kind, dir)
    }

    private fun writeGz(bodyGz: File, out: File, manifest: BackupManifest) {
        val plain = File(bodyGz.parentFile, bodyGz.name + ".plain")
        try {
            GZIPInputStream(FileInputStream(bodyGz), 1 shl 16).use { input ->
                FileOutputStream(plain).use { o -> input.copyTo(o, 1 shl 16) }
            }
            val len = plain.length()
            if (len <= 0) throw IllegalStateException("جسم النسخة فاضي — مفيش حاجة تتكتب")

            // آخر `}` في الجسم هو قفل الكائن الكبير؛ اللي قبله `_meta` (بتتكتب آخر حاجة في التصدير).
            val close = lastNonWhitespace(plain, len)
            if (close < 0 || byteAt(plain, close) != '}'.code) {
                throw IllegalStateException("جسم النسخة مش كائن JSON — آخره مش '}'")
            }
            val metaAt = lastIndexOf(plain, close, META_KEY_BYTES)

            GZIPOutputStream(FileOutputStream(out), 1 shl 16).use { gz ->
                if (metaAt < 0) {
                    // مفيش `_meta` خالص (قاعدة اتبنت من الشاشات من غير استيراد): بنكتبها إحنا.
                    copyRange(plain, 0, close, gz)
                    if (byteAt(plain, close - 1) != '{'.code) gz.write(','.code)
                    gz.write(("\"_meta\":{\"${BackupManifest.KEY}\":${manifest.toJson()}}").toByteArray(Charsets.UTF_8))
                    gz.write('}'.code)
                } else {
                    copyRange(plain, 0, metaAt, gz)
                    val tail = String(readRange(plain, metaAt, close), Charsets.UTF_8)
                    val colon = tail.indexOf(':')
                    if (colon < 0) throw IllegalStateException("_meta مش مقروءة في جسم النسخة")
                    val meta = try {
                        JSONObject(tail.substring(colon + 1))
                    } catch (e: Throwable) {
                        throw IllegalStateException("_meta مش JSON سليم: ${e.message}")
                    }
                    meta.put(BackupManifest.KEY, manifest.toJson())
                    gz.write(("\"_meta\":" + meta.toString()).toByteArray(Charsets.UTF_8))
                    gz.write('}'.code)
                }
            }
        } finally {
            plain.delete()
        }
    }

    private val META_KEY_BYTES = "\"_meta\":".toByteArray(Charsets.UTF_8)

    /** آخر مكان للنص ده قبل [before] — بحث من الآخر، لأن `_meta` بتتكتب في آخر الملف. */
    private fun lastIndexOf(file: File, before: Long, needle: ByteArray): Long {
        val window = maxOf(needle.size.toLong() * 4, 1 shl 12).toInt()
        var end = before
        while (end > 0) {
            val start = maxOf(0L, end - window)
            val chunk = readRange(file, start, end)
            var i = chunk.size - needle.size
            while (i >= 0) {
                var ok = true
                for (k in needle.indices) {
                    if (chunk[i + k] != needle[k]) { ok = false; break }
                }
                if (ok) return start + i
                i--
            }
            if (start == 0L) return -1
            // تداخل بسيط عشان النص ما يقعش بين قطعتين
            end = start + needle.size - 1
        }
        return -1
    }

    private fun lastNonWhitespace(file: File, len: Long): Long {
        var pos = len - 1
        while (pos >= 0) {
            val b = byteAt(file, pos)
            if (b != ' '.code && b != '\n'.code && b != '\r'.code && b != '\t'.code) return pos
            pos--
        }
        return -1
    }

    private fun byteAt(file: File, pos: Long): Int {
        if (pos < 0) return -1
        java.io.RandomAccessFile(file, "r").use { raf ->
            raf.seek(pos)
            return raf.read()
        }
    }

    private fun readRange(file: File, from: Long, to: Long): ByteArray {
        val size = (to - from).toInt()
        if (size <= 0) return ByteArray(0)
        val out = ByteArray(size)
        java.io.RandomAccessFile(file, "r").use { raf ->
            raf.seek(from)
            raf.readFully(out)
        }
        return out
    }

    private fun copyRange(file: File, from: Long, to: Long, out: java.io.OutputStream) {
        java.io.RandomAccessFile(file, "r").use { raf ->
            raf.seek(from)
            var remaining = to - from
            val buf = ByteArray(1 shl 16)
            while (remaining > 0) {
                val n = raf.read(buf, 0, minOf(buf.size.toLong(), remaining).toInt())
                if (n <= 0) throw IllegalStateException("جسم النسخة خلص قبل آخره")
                out.write(buf, 0, n)
                remaining -= n
            }
        }
    }
}
