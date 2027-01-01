package com.almandoub.nativeapp.backup

import java.io.InputStream
import java.io.OutputStream

/**
 * **سقوف القراءة** — الملفات اللي بتتقرا في البرنامج (نسخة احتياطية · ملف استيراد) بتيجي من
 * بره: واتساب، درايف، فلاشة، أو أي حد بيبعت ملف. من غير سقوف، ملف واحد كبير أو ملف مضغوط
 * «قنبلة» بيوقّف البرنامج ويملّي تخزين التليفون.
 *
 * الأرقام دي مبنية على الاستخدام الحقيقي: أكبر نسخة عند مينا ~٣٠–٦٠ ميجا مضغوطة (١٠ آلاف فاتورة
 * و٦٧ ألف بند)، فـ٥٠٠ ميجا سقف واسع جدًا لأي شركة، وأي ملف فوقه مش نسخة شغل حقيقي.
 */
object BackupLimits {

    /** أقصى حجم ملف مقروء من بره (مضغوط أو قاعدة) — ٥٠٠ ميجا. */
    const val MAX_FILE_BYTES = 500L * 1024 * 1024

    /** أقصى حجم بعد فك الضغط — ٢ جيجا. أكبر من أي شغل حقيقي، وأصغر من إنه يوقّف الجهاز. */
    const val MAX_PLAIN_BYTES = 2L * 1024 * 1024 * 1024

    /** أقصى عدد صفوف في جدول واحد. */
    const val MAX_ROWS_PER_TABLE = 2_000_000

    /** أقصى عدد صفوف في الملف كله. */
    const val MAX_TOTAL_ROWS = 8_000_000

    /** أقصى عمق لكائنات/مصفوفات JSON. `[[[[…` أعمق من كده مش ملف حقيقي. */
    const val MAX_JSON_DEPTH = 32

    /** أقصى طول لنص واحد (اسم · ملاحظة · عنوان). */
    const val MAX_STRING_CHARS = 4 * 1024 * 1024

    /** ملف أكبر من السقف — الرسالة بتوصل للمستخدم زي ما هي. */
    class TooBig(message: String) : IllegalStateException(message)
}

/**
 * قراءة بعدّاد: بترمي [BackupLimits.TooBig] أول ما الملف يعدّي السقف، بدل ما تكمّل لحد ما
 * التخزين يخلص.
 */
class LimitedInputStream(
    private val input: InputStream,
    private val max: Long,
    private val what: String = "الملف",
) : InputStream() {

    private var read = 0L

    override fun read(): Int {
        val b = input.read()
        if (b >= 0) count(1)
        return b
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
        val n = input.read(b, off, len)
        if (n > 0) count(n.toLong())
        return n
    }

    private fun count(n: Long) {
        read += n
        if (read > max) {
            throw BackupLimits.TooBig(
                "$what أكبر من الحد المسموح (${max / 1024 / 1024} ميجا) — اتأكد إنه ملف نسخة فعلاً",
            )
        }
    }

    override fun available(): Int = input.available()

    override fun close() = input.close()
}

/**
 * نسخ بسقف حجم — بيستخدم في استيراد الملفات اللي جاية من بره (مشاركة/فتح مستند).
 * بيرجّع عدد البايتات المنسوخة.
 */
fun InputStream.copyBounded(
    out: OutputStream,
    max: Long = BackupLimits.MAX_FILE_BYTES,
    what: String = "الملف",
): Long {
    val buffer = ByteArray(1 shl 16)
    var total = 0L
    while (true) {
        val n = read(buffer)
        if (n <= 0) break
        total += n
        if (total > max) {
            throw BackupLimits.TooBig(
                "$what أكبر من الحد المسموح (${max / 1024 / 1024} ميجا) — اتخد الملف من مصدره الأصلي",
            )
        }
        out.write(buffer, 0, n)
    }
    return total
}

/** طول الملف لو أمكن معرفته من المصدر (بيتجاهل اللي مش معروف). */
fun InputStream.knownLength(): Long? = try {
    available().toLong().takeIf { it > 0 }
} catch (e: Throwable) {
    null
}
