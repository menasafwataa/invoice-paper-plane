package com.almandoub.nativeapp

/**
 * **باركود Code 128-B** للّيبل: عرض كل رمز (بار/فراغ بالتناوب) من جدول ISO/IEC 15417،
 * والتحقق (checksum) بالوزن: أول رمز بعد البداية وزنه ١، والتاني ٢، وهكذا، والباقي mod 103.
 *
 * الحاجة اللي بتخلي الباركود ينقرا صح: مجموع عروض كل رمز ١١ موديول، ورمز الوقوف ١٣ موديول
 * (٧ عناصر). أي جدول غلط بيطلع باركود شكله حلو وما بيتقراش في المحل.
 */
object Barcode {

    /** عروض الرموز 0..106 — كل رمز ٦ أرقام (٣ بارات و٣ فراغات). */
    private val WIDTHS = arrayOf(
        "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213", "221312", "231212",
        "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131",
        "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321", "232121", "111323", "131123", "131321",
        "112313", "132113", "132311", "211313", "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
        "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
        "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
        "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111", "111242", "121142", "121241", "114212",
        "124112", "124211", "411212", "421112", "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
        "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412", "211214", "211232", "233111"
    )

    /** رمز الوقوف: ٤ بارات و٣ فراغات، ١٣ موديول. */
    const val STOP = "2331112"

    const val START_B = 104
    const val START_A = 103
    const val START_C = 105
    const val CODE_A = 101
    const val CODE_C = 99
    const val FNC1 = 102

    /** **التحقق**: مجموع (الرمز × وزنه) mod 103، والوزن يبدأ ١ من أول رمز بعد البداية. */
    fun checksum(values: List<Int>): Int {
        if (values.isEmpty()) return 0
        var sum = values[0]
        for (i in 1 until values.size) sum += values[i] * i
        return sum % 103
    }

    /**
     * عروض باركود Code 128-B لنص. بيرجع سلسلة أرقام (عروض بالتناوب: بار، فراغ، بار…).
     * النص لازم يكون ASCII من 32 لـ127؛ اللي بره كده بيترفض بدل ما يتكتب باركود غلط.
     */
    fun code128B(text: String): String {
        require(text.isNotEmpty()) { "مفيش نص للباركود" }
        val values = ArrayList<Int>()
        values.add(START_B)
        for (ch in text) {
            val c = ch.code
            require(c in 32..127) { "حرف مش مدعوم في الباركود: " + ch }
            values.add(c - 32)
        }
        values.add(checksum(values))
        val sb = StringBuilder()
        for (v in values) sb.append(WIDTHS[v])
        sb.append(STOP)
        return sb.toString()
    }

    /** أرقام باركود من الأرقام بس: Code C (كل رقمين رمز) — أقصر وأوضح للعين. */
    fun digits(text: String): String {
        val digits = text.filter { it.isDigit() }
        if (digits.isEmpty()) return ""
        if (digits.length % 2 != 0) return code128B(digits)
        val values = ArrayList<Int>()
        values.add(START_C)
        var i = 0
        while (i < digits.length) {
            values.add(digits.substring(i, i + 2).toInt())
            i += 2
        }
        values.add(checksum(values))
        val sb = StringBuilder()
        for (v in values) sb.append(WIDTHS[v])
        sb.append(STOP)
        return sb.toString()
    }

    /** الباركود كقائمة بارات/فراغات: `true` = بار. أول عنصر دايمًا بار. */
    fun bars(pattern: String): List<Boolean> {
        val out = ArrayList<Boolean>(pattern.length * 4)
        for ((idx, ch) in pattern.withIndex()) {
            val w = ch.digitToInt()
            val black = idx % 2 == 0
            repeat(w) { out.add(black) }
        }
        return out
    }

    /** عرض الباركود بالموديول — للتحقق إنه دخل في مقاس الليبل. */
    fun modules(pattern: String): Int = pattern.sumOf { it.digitToInt() }

    /** صورة رمادية بعد ما اتلفّت للاتجاه الصح، وعرضها وارتفاعها الجداد. */
    class Frame(val data: ByteArray, val width: Int, val height: Int)

    /**
     * **لف صورة الكاميرا للاتجاه الصح قبل القراءة**: الكاميرا بتبعت الصورة بوضع الحساس
     * (طولها في العرض)، والباركود واقف — من غير اللف اللي برّاح بيتقري عمودي. وباركودات
     * 1D (EAN/Code128) مش بتتقري خالص وهي متلفّة.
     */
    fun rotateYuv(data: ByteArray, width: Int, height: Int, degrees: Int): Frame {
        if (width <= 0 || height <= 0 || data.size < width * height) return Frame(data, width, height)
        return when (degrees % 360) {
            90 -> {
                // ٩٠ مع عقارب الساعة: بكسل (x, y) يروح (h-1-y, x)
                val out = ByteArray(width * height)
                var i = 0
                for (x in 0 until width) {
                    for (y in height - 1 downTo 0) {
                        out[i++] = data[y * width + x]
                    }
                }
                Frame(out, height, width)
            }
            180 -> {
                val out = ByteArray(width * height)
                for (i in 0 until width * height) out[i] = data[width * height - 1 - i]
                Frame(out, width, height)
            }
            270 -> {
                val out = ByteArray(width * height)
                var i = 0
                for (x in 0 until width) {
                    for (y in 0 until height) {
                        out[i++] = data[y * width + (width - 1 - x)]
                    }
                }
                Frame(out, height, width)
            }
            else -> Frame(data, width, height)
        }
    }
/**
     * **الماسح**: بيقرا الكود من البارات نفسها اللي اترسمت على الورق — عكس `code128B`/`digits`.
     *
     * ده الاختبار الحقيقي لليبل: مش إننا ولّدنا نمط، لكن إن النمط المطبوع لما يترجع لعناصر
     * ووزن التحقق يطلع **نفس الكود** اللي المستخدم كتبه. بيرجّع `null` لو النمط مقطوع أو
     * التحقق غلط — يعني الباركود ما يتقراش.
     */
    fun decode(pattern: String): String? {
        if (pattern.isEmpty() || !pattern.endsWith(STOP)) return null
        val body = pattern.dropLast(STOP.length)
        if (body.isEmpty() || body.length % 6 != 0) return null
        val values = ArrayList<Int>(body.length / 6)
        var i = 0
        while (i < body.length) {
            val v = WIDTHS.indexOf(body.substring(i, i + 6))
            if (v < 0) return null
            values.add(v)
            i += 6
        }
        if (values.size < 2) return null
        val check = values.removeAt(values.size - 1)
        if (checksum(values) != check) return null
        return when (values[0]) {
            START_B -> {
                val sb = StringBuilder()
                for (k in 1 until values.size) {
                    val v = values[k]
                    if (v < 0 || v > 94) return null
                    sb.append((v + 32).toChar())
                }
                sb.toString()
            }
            START_C -> {
                val sb = StringBuilder()
                for (k in 1 until values.size) {
                    val v = values[k]
                    if (v < 0 || v > 99) return null
                    sb.append(v.toString().padStart(2, '0'))
                }
                sb.toString()
            }
            else -> null
        }
    }
}
