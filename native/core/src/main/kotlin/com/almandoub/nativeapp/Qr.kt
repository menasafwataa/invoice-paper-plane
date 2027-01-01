package com.almandoub.nativeapp

/**
 * **رمز QR للفاتورة** — مُولّد كامل جوه التطبيق، من غير مكتبة ولا إنترنت (قاعدة مينا: أوفلاين بالكامل).
 *
 * الوضع الوحيد اللي بنستخدمه: **بايت (UTF-8)** بمستوى تصحيح **M**، والإصدارات ١ لـ١٠ بس
 * (لحد ٢١٣ بايت — أكبر من أي حمولة فاتورة). لو النص أكبر من كده، `encode` بترجّع `null`
 * وده مقصود: رمز ناقص أسوأ من مفيش رمز.
 *
 * **التحقق**: الاختبار بيقارن مصفوفة كل إصدار وماسك بمصفوفة `segno` (مرجع QR مستقل) بالحرف —
 * مش بس «شكله حلو». أي خطأ في جدول ECC أو في ترتيب التشفير بيطلع رمز ما بيتقراش.
 */
object Qr {

    /** مستوى التصحيح M — التوازن المعتاد: ١٥٪ تلف مسموح من غير ما الرمز يتضخم. */
    const val ECC_M = 0

    /** حمولة أكبر من كده بتترفض (إصدار ١٠ عند M = ٢١٣ بايت ناقص الترويسة). */
    const val MAX_BYTES = 213

    class Code(val version: Int, val size: Int, val mask: Int, val modules: Array<BooleanArray>) {
        operator fun get(row: Int, col: Int): Boolean = modules[row][col]

        /** SVG جوه HTML: كل موديول مستطيل أسود — حاد عند أي مقاس طباعة، من غير صور. */
        fun svg(modulePx: Int = 3, quiet: Int = 4): String {
            val total = (size + quiet * 2) * modulePx
            val sb = StringBuilder()
            sb.append("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"").append(total)
                .append("\" height=\"").append(total)
                .append("\" viewBox=\"0 0 ").append(total).append(' ').append(total)
                .append("\" shape-rendering=\"crispEdges\">")
            sb.append("<rect width=\"").append(total).append("\" height=\"").append(total).append("\" fill=\"#fff\"/>")
            for (r in 0 until size) {
                var c = 0
                while (c < size) {
                    if (!modules[r][c]) { c++; continue }
                    // مدى أفقي متصل = مستطيل واحد بدل موديول موديول (ملف أصغر بنفس الشكل)
                    val start = c
                    while (c < size && modules[r][c]) c++
                    sb.append("<rect x=\"").append((quiet + start) * modulePx)
                        .append("\" y=\"").append((quiet + r) * modulePx)
                        .append("\" width=\"").append((c - start) * modulePx)
                        .append("\" height=\"").append(modulePx).append("\" fill=\"#000\"/>")
                }
            }
            sb.append("</svg>")
            return sb.toString()
        }
    }

    /**
     * (ecc لكل بلوك، عدد بلوكات المجموعة ١، بيانات لكل بلوك في المجموعة ١،
     *  عدد بلوكات المجموعة ٢، بيانات لكل بلوك في المجموعة ٢) — جدول ISO/IEC 18004 لمستوى M.
     */
    private val BLOCKS_M = arrayOf(
        intArrayOf(0, 0, 0, 0, 0), // إصدار ٠ مش موجود
        intArrayOf(10, 1, 16, 0, 0),
        intArrayOf(16, 1, 28, 0, 0),
        intArrayOf(26, 1, 44, 0, 0),
        intArrayOf(18, 2, 32, 0, 0),
        intArrayOf(24, 2, 43, 0, 0),
        intArrayOf(16, 4, 27, 0, 0),
        intArrayOf(18, 4, 31, 0, 0),
        intArrayOf(22, 2, 38, 2, 39),
        intArrayOf(22, 3, 36, 2, 37),
        intArrayOf(26, 4, 43, 1, 44),
    )

    /** مراكز أنماط المحاذاة لكل إصدار (١–١٠). */
    private val ALIGN = arrayOf(
        intArrayOf(),
        intArrayOf(),
        intArrayOf(6, 18),
        intArrayOf(6, 22),
        intArrayOf(6, 26),
        intArrayOf(6, 30),
        intArrayOf(6, 34),
        intArrayOf(6, 22, 38),
        intArrayOf(6, 24, 42),
        intArrayOf(6, 26, 46),
        intArrayOf(6, 28, 50),
    )

    private fun dataCodewords(version: Int): Int {
        val b = BLOCKS_M[version]
        return b[1] * b[2] + b[3] * b[4]
    }

    /** أقل إصدار يشيل النص، أو null لو مفيش. */
    fun versionFor(text: String): Int? {
        val bytes = text.toByteArray(Charsets.UTF_8).size
        if (bytes > MAX_BYTES) return null
        for (v in 1..10) {
            val countBits = if (v < 10) 8 else 16
            val needed = 4 + countBits + bytes * 8
            if (needed <= dataCodewords(v) * 8) return v
        }
        return null
    }

    /**
     * يرمّز النص. بيرجّع `null` لو النص أطول من اللي بندعمه.
     * `mask` للاختبار: تثبيت الماسك ومقارنة المصفوفة بمرجع مستقل.
     */
    fun encode(text: String, mask: Int? = null): Code? {
        val version = versionFor(text) ?: return null
        val data = dataBits(text, version)
        val codewords = interleave(data, version)
        var best: Code? = null
        var bestPenalty = Int.MAX_VALUE
        if (mask != null) {
            val modules = place(codewords, version, mask)
            return Code(version, modules.size, mask, modules)
        }
        for (candidate in 0 until 8) {
            val modules = place(codewords, version, candidate)
            val score = penalty(modules)
            if (score < bestPenalty) {
                bestPenalty = score
                best = Code(version, modules.size, candidate, modules)
            }
        }
        return best
    }

    // ————————————————————— البيانات —————————————————————

    private fun dataBits(text: String, version: Int): ByteArray {
        val payload = text.toByteArray(Charsets.UTF_8)
        val capacity = dataCodewords(version)
        val bits = ArrayList<Boolean>(capacity * 8)
        fun push(value: Int, count: Int) {
            for (i in count - 1 downTo 0) bits.add(((value ushr i) and 1) == 1)
        }
        push(0b0100, 4) // بايت
        push(payload.size, if (version < 10) 8 else 16)
        for (b in payload) push(b.toInt() and 0xff, 8)
        // منهي: ٤ أصفار (أو أقل لو مفيش مساحة)، وبعدها حشو لحد حدود البايت
        val maxBits = capacity * 8
        var term = minOf(4, maxBits - bits.size)
        while (term-- > 0) bits.add(false)
        while (bits.size % 8 != 0) bits.add(false)
        val out = ArrayList<Int>(capacity)
        var i = 0
        while (i < bits.size) {
            var v = 0
            for (k in 0 until 8) v = (v shl 1) or (if (bits[i + k]) 1 else 0)
            out.add(v)
            i += 8
        }
        // حشو قياسي: EC ثم 11 بالتبادل
        var pad = true
        while (out.size < capacity) {
            out.add(if (pad) 0xEC else 0x11)
            pad = !pad
        }
        return ByteArray(out.size) { out[it].toByte() }
    }

    /** تقسيم لبلوكات + ريد-سولومون + تشفير متبادل (نفس ترتيب المعيار). */
    private fun interleave(data: ByteArray, version: Int): ByteArray {
        val b = BLOCKS_M[version]
        val eccLen = b[0]
        val groups = ArrayList<Int>() // عدد البيانات لكل بلوك بالترتيب
        repeat(b[1]) { groups.add(b[2]) }
        repeat(b[3]) { groups.add(b[4]) }
        val blocks = ArrayList<ByteArray>(groups.size)
        val eccs = ArrayList<ByteArray>(groups.size)
        var pos = 0
        for (size in groups) {
            val block = data.copyOfRange(pos, pos + size)
            pos += size
            blocks.add(block)
            eccs.add(reedSolomon(block, eccLen))
        }
        val out = ByteArray(data.size + eccLen * groups.size)
        var o = 0
        val maxData = groups.maxOrNull() ?: 0
        for (i in 0 until maxData) {
            for (block in blocks) if (i < block.size) out[o++] = block[i]
        }
        for (i in 0 until eccLen) {
            for (ecc in eccs) out[o++] = ecc[i]
        }
        return out
    }

    // ————————————————————— ريد-سولومون على GF(256) —————————————————————

    private val EXP = IntArray(512)
    private val LOG = IntArray(256)

    init {
        var x = 1
        for (i in 0 until 255) {
            EXP[i] = x
            LOG[x] = i
            x = x shl 1
            if (x and 0x100 != 0) x = x xor 0x11D
        }
        for (i in 255 until 512) EXP[i] = EXP[i - 255]
    }

    private fun mul(a: Int, b: Int): Int {
        if (a == 0 || b == 0) return 0
        return EXP[LOG[a] + LOG[b]]
    }

    private fun generator(degree: Int): IntArray {
        var g = intArrayOf(1)
        for (i in 0 until degree) {
            val next = IntArray(g.size + 1)
            for (j in g.indices) {
                next[j] = next[j] xor g[j]
                next[j + 1] = next[j + 1] xor mul(g[j], EXP[i])
            }
            g = next
        }
        return g
    }

    private fun reedSolomon(data: ByteArray, degree: Int): ByteArray {
        val gen = generator(degree)
        val res = IntArray(degree)
        for (d in data) {
            val factor = (d.toInt() and 0xff) xor res[0]
            System.arraycopy(res, 1, res, 0, degree - 1)
            res[degree - 1] = 0
            for (i in 0 until degree) res[i] = res[i] xor mul(gen[i + 1], factor)
        }
        return ByteArray(degree) { res[it].toByte() }
    }

    // ————————————————————— الرسم —————————————————————

    private fun place(codewords: ByteArray, version: Int, mask: Int): Array<BooleanArray> {
        val size = version * 4 + 17
        val m = Array(size) { BooleanArray(size) }
        val fixed = Array(size) { BooleanArray(size) } // موديولات وظيفية — مش بتتغطى بالبيانات

        fun setModule(r: Int, c: Int, dark: Boolean) {
            if (r in 0 until size && c in 0 until size) {
                m[r][c] = dark
                fixed[r][c] = true
            }
        }

        // أنماط الاكتشاف + الفواصل
        for (i in 0 until 8) {
            setModule(7, i, false); setModule(i, 7, false)
            setModule(7, size - 1 - i, false); setModule(i, size - 8, false)
            setModule(size - 8, i, false); setModule(size - 1 - i, 7, false)
        }
        fun finder(top: Int, left: Int) {
            for (r in -1..7) for (c in -1..7) {
                val inside = r in 0..6 && c in 0..6
                val dark = inside && (r == 0 || r == 6 || c == 0 || c == 6 || (r in 2..4 && c in 2..4))
                setModule(top + r, left + c, dark)
            }
        }
        finder(0, 0); finder(0, size - 7); finder(size - 7, 0)

        // التوقيت
        for (i in 8 until size - 8) {
            val dark = i % 2 == 0
            setModule(6, i, dark)
            setModule(i, 6, dark)
        }

        // المحاذاة
        val centers = ALIGN[version]
        for (r in centers) for (c in centers) {
            // ما تتلاقاش مع أنماط الاكتشاف
            if ((r == 6 && c == 6) || (r == 6 && c == size - 7) || (r == size - 7 && c == 6)) continue
            for (dr in -2..2) for (dc in -2..2) {
                val dark = Math.max(Math.abs(dr), Math.abs(dc)) != 1
                setModule(r + dr, c + dc, dark)
            }
        }

        // الموديول الغامق الثابت + احتياطي معلومات الشكل
        setModule(size - 8, 8, true)
        for (i in 0..8) { if (!fixed[8][i]) setModule(8, i, false) }
        for (i in 0..8) { if (!fixed[i][8]) setModule(i, 8, false) }
        for (i in 0..7) setModule(8, size - 1 - i, false)
        for (i in 0..6) setModule(size - 1 - i, 8, false)

        // معلومات الإصدار (٧ وأكبر)
        if (version >= 7) {
            var rem = version
            for (i in 0 until 12) rem = (rem shl 1) xor (((rem ushr 11) and 1) * 0x1F25)
            val bits = (version shl 12) or rem
            for (i in 0 until 18) {
                val dark = ((bits ushr i) and 1) == 1
                val a = size - 11 + (i % 3)
                val b = i / 3
                setModule(b, a, dark)
                setModule(a, b, dark)
            }
        }

        // البيانات: تعبئة متعرّجة من تحت اليمين
        var bitIndex = 0
        val totalBits = codewords.size * 8
        var col = size - 1
        var upward = true
        while (col > 0) {
            if (col == 6) col-- // عمود التوقيت مش بيتكتب فيه
            for (i in 0 until size) {
                val row = if (upward) size - 1 - i else i
                for (k in 0..1) {
                    val c = col - k
                    if (fixed[row][c]) continue
                    var dark = false
                    if (bitIndex < totalBits) {
                        val byte = codewords[bitIndex / 8].toInt() and 0xff
                        dark = ((byte ushr (7 - (bitIndex % 8))) and 1) == 1
                        bitIndex++
                    }
                    if (maskBit(mask, row, c)) dark = !dark
                    m[row][c] = dark
                }
            }
            upward = !upward
            col -= 2
        }

        writeFormat(m, size, mask)
        return m
    }

    private fun maskBit(mask: Int, r: Int, c: Int): Boolean = when (mask) {
        0 -> (r + c) % 2 == 0
        1 -> r % 2 == 0
        2 -> c % 3 == 0
        3 -> (r + c) % 3 == 0
        4 -> (r / 2 + c / 3) % 2 == 0
        5 -> (r * c) % 2 + (r * c) % 3 == 0
        6 -> ((r * c) % 2 + (r * c) % 3) % 2 == 0
        else -> ((r + c) % 2 + (r * c) % 3) % 2 == 0
    }

    /** معلومات الشكل: مستوى M + الماسك، BCH(15,5)، ومقصوصة على الخانتين. */
    private fun writeFormat(m: Array<BooleanArray>, size: Int, mask: Int) {
        val data = (ECC_M shl 3) or mask
        var rem = data
        for (i in 0 until 10) rem = (rem shl 1) xor (((rem ushr 9) and 1) * 0x537)
        val bits = ((data shl 10) or rem) xor 0x5412
        // الترتيب **من الأكبر للأصغر**: أول خانة في السلسلة بتتحط في (8,0)، زي المعيار.
        fun bit(i: Int): Boolean = ((bits ushr (14 - i)) and 1) == 1
        // النسخة الأولى: حول نمط الاكتشاف الشمال غرب
        for (i in 0..5) m[8][i] = bit(i)
        m[8][7] = bit(6)
        m[8][8] = bit(7)
        m[7][8] = bit(8)
        for (i in 9..14) m[14 - i][8] = bit(i)
        // النسخة التانية: تحت النمط الشمال شرق (٧ خانات) وفوق النمط الجنوب غرب (٨ خانات)
        for (i in 0..6) m[size - 1 - i][8] = bit(i)
        for (i in 7..14) m[8][size - 15 + i] = bit(i)
        m[size - 8][8] = true
    }

    /** جزاء الماسك (قواعد المعيار الأربعة) — بنختار أقل جزاء. */
    private fun penalty(m: Array<BooleanArray>): Int {
        val size = m.size
        var score = 0
        // ١: خمسة متتاليين أو أكتر بنفس اللون في صف أو عمود
        for (r in 0 until size) {
            var run = 1
            for (c in 1 until size) {
                if (m[r][c] == m[r][c - 1]) run++ else { if (run >= 5) score += 3 + (run - 5); run = 1 }
            }
            if (run >= 5) score += 3 + (run - 5)
        }
        for (c in 0 until size) {
            var run = 1
            for (r in 1 until size) {
                if (m[r][c] == m[r - 1][c]) run++ else { if (run >= 5) score += 3 + (run - 5); run = 1 }
            }
            if (run >= 5) score += 3 + (run - 5)
        }
        // ٢: مربع ٢×٢ بنفس اللون
        for (r in 0 until size - 1) for (c in 0 until size - 1) {
            val v = m[r][c]
            if (v == m[r][c + 1] && v == m[r + 1][c] && v == m[r + 1][c + 1]) score += 3
        }
        // ٣: نمط ١:١:٣:١:١ مع أربع فراغات (بالاتجاهين)
        val pattern = booleanArrayOf(true, false, true, true, true, false, true, false, false, false, false)
        fun matches(get: (Int) -> Boolean, start: Int): Boolean {
            for (i in pattern.indices) if (get(start + i) != pattern[i]) return false
            return true
        }
        fun matchesRev(get: (Int) -> Boolean, start: Int): Boolean {
            for (i in pattern.indices) if (get(start + i) != pattern[pattern.size - 1 - i]) return false
            return true
        }
        for (r in 0 until size) {
            for (c in 0..size - 11) {
                val row = { i: Int -> m[r][c + i] }
                if (matches(row, 0) || matchesRev(row, 0)) score += 40
            }
        }
        for (c in 0 until size) {
            for (r in 0..size - 11) {
                val colFn = { i: Int -> m[r + i][c] }
                if (matches(colFn, 0) || matchesRev(colFn, 0)) score += 40
            }
        }
        // ٤: نسبة المربعات الغامقة
        var dark = 0
        for (r in 0 until size) for (c in 0 until size) if (m[r][c]) dark++
        val percent = dark * 100.0 / (size * size)
        val k = Math.floor(Math.abs(percent - 50) / 5).toInt()
        score += k * 10
        return score
    }
}
