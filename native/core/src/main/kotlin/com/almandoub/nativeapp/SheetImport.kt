package com.almandoub.nativeapp

import java.time.LocalDate
import java.util.zip.ZipInputStream

/**
 * **استيراد Excel و CSV**: قراءة الملف، تدوير العناوين، تطبيع الأسماء، تخمين الأعمدة،
 * وتحويل القيم. الطبقة دي **قراءة وتخطيط بس** — مفيش كتابة في القاعدة هنا (الكتابة في
 * `BackupStore` وبتبدأ من نسخة من القاعدة الحالية).
 *
 * القواعد من مواصفة مينا (٣١ ديسمبر ٢٠٢٦): الأرقام بتتخزن إنجليزي، والتواريخ بتتخزن
 * **١٢:٠٠ ظهرًا بتوقيت القاهرة** عشان ما تتزحلقش يوم.
 */
object SheetImport {

    enum class Format { XLSX, XLS_OLD, CSV, UNKNOWN }

    /** كشف النوع من **محتوى** الملف مش من امتداده. */
    fun detect(bytes: ByteArray): Format {
        if (bytes.size < 4) return Format.UNKNOWN
        if (bytes[0] == 0x50.toByte() && bytes[1] == 0x4B.toByte()) return Format.XLSX
        val ole = byteArrayOf(0xD0.toByte(), 0xCF.toByte(), 0x11, 0xE0.toByte(), 0xA1.toByte(), 0xB1.toByte(), 0x1A, 0xE1.toByte())
        if (bytes.size >= 8 && ole.indices.all { bytes[it] == ole[it] }) return Format.XLS_OLD
        return Format.CSV
    }

    // ---------------------------------------------------------------- CSV

    data class Table(val headers: List<String>, val rows: List<List<String>>)

    /** فاصل الأعمدة اللي بيطلع نفس عدد الأعمدة في أغلب السطور. */
    fun guessSeparator(lines: List<String>): Char {
        val candidates = listOf(',', ';', '\t', '|')
        var best = ','
        var bestScore = -1
        for (c in candidates) {
            // **السطور اللي مفيهاش الفاصل ما تتحسبش**: سطر عنوان فوق الجدول كان بيخلي
            // الفاصل الغلط يكسب (كل السطور = عمود واحد).
            val counts = lines.take(20).filter { it.isNotBlank() && it.contains(c) }.map { splitLine(it, c).size }
            if (counts.size < 2) continue
            val mode = counts.groupingBy { it }.eachCount().maxByOrNull { it.value }!!
            // بنكافئ الفاصل اللي بيدي نفس العدد في سطور كتير، وبعدد أعمدة أكبر من ١
            val score = mode.value * 10 + if (mode.key > 1) 5 else 0
            if (score > bestScore) { bestScore = score; best = c }
        }
        return best
    }

    /** سطر CSV بعلامات تنصيص: `"a,b"` عمود واحد، و`""` جواه = علامة تنصيص. */
    fun splitLine(line: String, sep: Char): List<String> {
        val out = ArrayList<String>()
        val sb = StringBuilder()
        var inQuotes = false
        var i = 0
        while (i < line.length) {
            val ch = line[i]
            when {
                inQuotes && ch == '"' && i + 1 < line.length && line[i + 1] == '"' -> { sb.append('"'); i++ }
                ch == '"' -> inQuotes = !inQuotes
                ch == sep && !inQuotes -> { out.add(sb.toString()); sb.setLength(0) }
                else -> sb.append(ch)
            }
            i++
        }
        out.add(sb.toString())
        return out
    }

    /** ترميز CSV: BOM أولًا، وبعدين UTF-8 صارم، ولو فشل إلى Windows-1256. */
    fun decodeCsv(bytes: ByteArray): String {
        if (bytes.size >= 3 && bytes[0] == 0xEF.toByte() && bytes[1] == 0xBB.toByte() && bytes[2] == 0xBF.toByte()) {
            return String(bytes, 3, bytes.size - 3, Charsets.UTF_8)
        }
        val strict = Charsets.UTF_8.newDecoder()
        return try {
            strict.decode(java.nio.ByteBuffer.wrap(bytes)).toString()
        } catch (e: Throwable) {
            String(bytes, charset("windows-1256"))
        }
    }

    // ---------------------------------------------------------------- تطبيع

    /**
     * تطبيع اسم العمود: تشيل التشكيل والتطويل، توحّد الألف والياء والتاء المربوطة، تشيل «ال»
     * من أول الكلمة، تشيل المسافات والشرطات والأقواس والرموز، وتحوّل الأرقام العربية.
     * «الإجمالــي (ج.م)» إلى `اجمالي جم`.
     */
    fun normalize(raw: String): String {
        val sb = StringBuilder(raw.length)
        for (ch in raw) {
            var c = ch
            when (c) {
                in '\u064B'..'\u065F', '\u0670', '\u0640' -> continue          // تشكيل وتطويل
                'أ', 'إ', 'آ', 'ٱ' -> c = 'ا'
                'ى' -> c = 'ي'
                'ة' -> c = 'ه'
                'ؤ' -> c = 'و'
                'ئ' -> c = 'ي'
                in '٠'..'٩' -> c = ('0' + (c - '٠'))
                in '۰'..'۹' -> c = ('0' + (c - '۰'))
                '٬' -> c = ','
                '٫' -> c = '.'
            }
            if (c.isLetterOrDigit()) sb.append(c)
        }
        var s = sb.toString()
        // «ال» من أول الكلمة: الحساب ← حساب
        if (s.startsWith("ال") && s.length > 3) s = s.substring(2)
        return s
    }

    // ---------------------------------------------------------------- العناوين

    /** الحقول اللي البرنامج بيفهمها، ومرادفاتها العربية. */
    val ALIASES: Map<String, List<String>> = mapOf(
        "party_name" to listOf("اسم العميل", "العميل", "اسم الحساب", "الحساب", "الطرف", "اسم الطرف", "الزبون", "اسم الزبون", "التاجر", "اسم التاجر", "المورد", "اسم المورد", "الجهة", "اسم الجهة", "صاحب الحساب", "كارت العميل"),
        "party_phone" to listOf("الهاتف", "التليفون", "الموبايل", "رقم التليفون", "رقم الموبايل", "تليفون", "واتساب", "الجوال"),
        "party_code" to listOf("كود العميل", "كود الحساب", "رقم العميل", "كود الطرف", "رقم الحساب", "كود المورد"),
        "party_kind" to listOf("النوع", "نوع الحساب", "عميل/مورد", "التصنيف"),
        "doc_number" to listOf("رقم الفاتورة", "رقم المستند", "رقم السند", "المسلسل", "فاتورة رقم", "رقم الحركة", "رقم القيد", "المستند", "رقم"),
        "doc_date" to listOf("التاريخ", "تاريخ الفاتورة", "تاريخ المستند", "تاريخ الحركة", "تاريخ السند", "اليوم", "تاريخ البيع"),
        "doc_total" to listOf("الإجمالي", "إجمالي الفاتورة", "المبلغ", "المبلغ الإجمالي", "القيمة", "قيمة الفاتورة", "الصافي", "المستحق", "المطلوب", "إجمالي المستند", "الجملة"),
        "doc_paid" to listOf("المدفوع", "المدفوعات", "دفعة", "الواصل", "المحصل", "تحصيل", "العربون"),
        "doc_remaining" to listOf("الباقي", "المتبقي", "الآجل", "الأجل", "المديونية", "الرصيد", "المطلوب دفعه"),
        "doc_discount" to listOf("الخصم", "قيمة الخصم", "خصم الفاتورة", "نسبة الخصم"),
        "doc_extra" to listOf("الإضافات", "المصاريف", "تحميل", "نولون", "الشحن", "خدمة", "انتقالات"),
        "doc_notes" to listOf("ملاحظات", "ملحوظة", "بيان", "الوصف", "التفاصيل", "تعليق"),
        "payment_method" to listOf("طريقة الدفع", "وسيلة الدفع", "الدفع", "الوسيلة", "طريقة التحصيل"),
        "product_name" to listOf("اسم الصنف", "الصنف", "المنتج", "اسم المنتج", "السلعة", "المادة", "بيان الصنف"),
        "product_code" to listOf("كود الصنف", "كود المنتج", "رقم الصنف", "الكود", "كود"),
        "barcode" to listOf("الباركود", "الكود الدولي"),
        "unit" to listOf("الوحدة", "وحدة القياس", "الوحدة الكبرى", "نوع الوحدة", "التعبئة"),
        "unit_factor" to listOf("معامل الوحدة", "عدد القطع في الوحدة", "القطع في الكرتونة", "الوحدة الصغرى"),
        "qty" to listOf("الكمية", "العدد", "الكمية المباعة", "عدد الوحدات", "الكمية المرتجعة"),
        "unit_price" to listOf("السعر", "سعر الوحدة", "سعر القطعة", "سعر الصنف", "السعر الفردي"),
        "line_total" to listOf("إجمالي البند", "قيمة البند", "إجمالي السطر"),
        "cost_price" to listOf("سعر الشراء", "التكلفة", "سعر التكلفة", "تكلفة الصنف", "آخر سعر شراء"),
        "unit_cost" to listOf("تكلفة البيع", "تكلفة الوحدة", "تكلفة البند"),
        "sale_price" to listOf("سعر البيع", "سعر الجمهور", "سعر البيع للعميل"),
        "stock_qty" to listOf("المخزون", "الرصيد بالمخزن", "الكمية الموجودة", "الرصيد الحالي", "كمية المخزون", "الموجود"),
        "reorder_level" to listOf("حد الطلب", "الحد الأدنى", "حد إعادة الطلب", "أقل كمية"),
        "category" to listOf("التصنيف", "المجموعة", "القسم", "العائلة"),
        "opening_balance" to listOf("الرصيد الافتتاحي", "رصيد سابق", "الحساب السابق", "الرصيد السابق", "الرصيد القديم"),
        "amount" to listOf("مبلغ السند", "المبلغ المدفوع", "مبلغ التحصيل"),
    )

    /** درجة التخمين لعمود واحد مقابل حقل واحد (١٠٠ · ٨٥ · ٧٠ · ٤٠ · ٠). */
    fun score(header: String, field: String): Int {
        val h = normalize(header)
        if (h.isEmpty()) return 0
        val aliases = ALIASES[field].orEmpty().map { normalize(it) }
        if (aliases.contains(h)) return 100
        if (aliases.any { it.isNotEmpty() && h.contains(it) }) return 85
        val fieldName = normalize(field)
        if (aliases.any { a -> a.isNotEmpty() && a.contains(h) && h.length >= 3 }) return 40
        if (h.contains(fieldName)) return 40
        return 0
    }

    /** أعلى حقل لكل عمود، بشرط ما يتكررش الحقل على أكتر من عمود. */
    fun guess(headers: List<String>, fields: List<String>): Map<Int, String> {
        val pairs = ArrayList<Triple<Int, String, Int>>()
        for ((i, h) in headers.withIndex()) {
            for (f in fields) {
                val sc = score(h, f)
                if (sc >= 40) pairs.add(Triple(i, f, sc))
            }
        }
        pairs.sortByDescending { it.third }
        val usedFields = HashSet<String>()
        val usedCols = HashSet<Int>()
        val out = LinkedHashMap<Int, String>()
        for ((col, field, _) in pairs) {
            if (field in usedFields || col in usedCols) continue
            usedFields.add(field); usedCols.add(col); out[col] = field
        }
        return out
    }

    /** صف العناوين: أعلى عدد خلايا مفهومة، واللي بعده لازم يكون فيه بيانات. */
    fun headerRow(rows: List<List<String>>, fields: List<String>, maxScan: Int = 30): Int {
        var bestRow = -1
        var bestScore = 0
        for (i in 0 until minOf(maxScan, rows.size)) {
            val cells = rows[i]
            var sc = 0
            for (c in cells) if (fields.any { score(c, it) >= 70 }) sc++
            // الصف اللي بعده فاضي = غالبًا آخر سطر عناوين مش بيانات
            val hasDataBelow = i + 1 < rows.size && rows[i + 1].any { it.isNotBlank() }
            if (sc > bestScore && (hasDataBelow || i == rows.size - 1)) { bestScore = sc; bestRow = i }
        }
        return if (bestScore > 0) bestRow else -1
    }

    // ---------------------------------------------------------------- القيم

    /** رقم من أي شكل: `1,500.50` · `1.500,50` · `(500)` · `٥٠٠` · `500 ج.م` · فاضي = null. */
    fun number(raw: String?): Double? {
        var s = (raw ?: "").trim()
        if (s.isEmpty() || s == "-" || s == "—" || s == "–") return null
        var negative = false
        if (s.startsWith("(") && s.endsWith(")")) { negative = true; s = s.substring(1, s.length - 1) }
        if (s.endsWith("-")) { negative = true; s = s.dropLast(1) }
        // رموز عملة ونسبة
        s = s.replace(Regex("[جج]\\s*\\.?\\s*م|جنيه|EGP|\\$|ر\\.س|SAR|%"), " ")
        val arabic = StringBuilder()
        for (ch in s) {
            arabic.append(
                when (ch) {
                    in '٠'..'٩' -> ('0' + (ch - '٠'))
                    in '۰'..'۹' -> ('0' + (ch - '۰'))
                    '٬' -> ','
                    '٫' -> '.'
                    else -> ch
                },
            )
        }
        s = arabic.toString().replace(" ", "").replace("\u00A0", "")
        if (s.startsWith("-")) { negative = true; s = s.substring(1) }
        if (s.isEmpty()) return null
        // **الفاصلة العشرية** (١ يناير ٢٠٢٧): «12,5» كانت بتتحسب ١٢٥ (×١٠) — فاصلة واحدة
        // وبعدها رقم أو رقمين = علامة عشرية، مش آلاف. «1,500» (٣ أرقام) تفضل آلاف زي المصري.
        if (Regex("^\\d{1,3}(\\.\\d{3})+(,\\d{1,2})?$").matches(s)) {
            // أوروبي: 1.500,50
            s = s.replace(".", "").replace(",", ".")
        } else if (Regex("^\\d+,\\d{1,2}$").matches(s)) {
            s = s.replace(",", ".")
        } else {
            s = s.replace(",", "")
        }
        val v = s.toDoubleOrNull() ?: return null
        return if (negative) -v else v
    }

    /** تاريخ من أي شكل إلى `yyyy-MM-dd` (يوم القاهرة). خارج المدى أو مش مفهوم = null. */
    fun date(raw: String?): String? {
        val s = (raw ?: "").trim()
        if (s.isEmpty()) return null
        val digits = StringBuilder()
        for (ch in s) digits.append(if (ch in '٠'..'٩') ('0' + (ch - '٠')) else ch)
        val t = digits.toString()

        // تاريخ إكسل التسلسلي
        t.toDoubleOrNull()?.let { serial ->
            if (serial > 20000 && serial < 60000) {
                // ١٩٠٠ مع تصحيح خطأ السنة الكبيسة (التسلسل ٦٠)
                val days = if (serial > 59) serial - 1 else serial
                return LocalDate.of(1899, 12, 31).plusDays(days.toLong()).toString()
            }
        }
        // ISO
        Regex("^(\\d{4})-(\\d{1,2})-(\\d{1,2})").find(t)?.let { m ->
            return safeDate(m.groupValues[1].toInt(), m.groupValues[2].toInt(), m.groupValues[3].toInt())
        }
        // يوم/شهر/سنة أو شهر/يوم/سنة
        Regex("^(\\d{1,2})[/\\-.](\\d{1,2})[/\\-.](\\d{2,4})").find(t)?.let { m ->
            val a = m.groupValues[1].toInt(); val b = m.groupValues[2].toInt()
            var y = m.groupValues[3].toInt(); if (y < 100) y += 2000
            // الجزء الأول > ١٢ يعني يوم-شهر. وإلا نفترض المصري (يوم-شهر) زي البرنامج القديم.
            val day = if (a > 12) a else a
            val month = if (a > 12) b else b
            return safeDate(y, month, day)
        }
        // ٣١ ديسمبر ٢٠٢٦
        val months = listOf("يناير", "فبراير", "مارس", "ابريل", "مايو", "يونيو", "يوليو", "اغسطس", "سبتمبر", "اكتوبر", "نوفمبر", "ديسمبر")
        val norm = normalize(t)
        for ((idx, name) in months.withIndex()) {
            val n = normalize(name)
            val pos = norm.indexOf(n)
            if (pos >= 0) {
                val day = Regex("\\d{1,2}").find(norm)?.value?.toIntOrNull() ?: return null
                val year = Regex("(19|20)\\d{2}").find(norm)?.value?.toIntOrNull() ?: return null
                return safeDate(year, idx + 1, day)
            }
        }
        return null
    }

    private fun safeDate(y: Int, m: Int, d: Int): String? {
        if (y < 2000 || y > 2035 || m !in 1..12 || d !in 1..31) return null
        return try { LocalDate.of(y, m, d).toString() } catch (e: Throwable) { null }
    }
}

/**
 * **قارئ xlsx بالبث** — ملف إكسل من غير أي مكتبة: فك الـzip، وقراءة XML حرف وراء حرف.
 *
 * السبب: مواصفة مينا (§١١) بتطلب رام ثابتة مهما كان حجم الملف، فممنوع تحميل الشيت كله في
 * الرام. الصفوف بتوصل واحدة واحدة لـ`onRow`، واللي بيتخزن بس: الأسماء المشتركة و٥ صفوف معاينة.
 */
object XlsxReader {

    /** أسماء الشيتات بترتيبها في الملف. */
    fun sheets(open: () -> java.io.InputStream): List<String> {
        val out = ArrayList<String>()
        val workbook = entry(open, "xl/workbook.xml") ?: return out
        for (tag in Regex("<sheet\\b[^>]*>").findAll(workbook)) {
            val name = attr(tag.value, "name") ?: continue
            out.add(unescape(name))
        }
        return out
    }

    /** مسار ملف الشيت رقم `index` (٠ = الأول) جوه الـzip. */
    fun sheetPath(open: () -> java.io.InputStream, index: Int): String {
        val workbook = entry(open, "xl/workbook.xml")
        val rels = entry(open, "xl/_rels/workbook.xml.rels")
        if (workbook == null) return "xl/worksheets/sheet${index + 1}.xml"
        val sheets = Regex("<sheet\\b[^>]*>").findAll(workbook).toList()
        val tag = sheets.getOrNull(index)?.value
        val rid = tag?.let { attr(it, "r:id") }
        if (rid != null && rels != null) {
            for (rel in Regex("<Relationship\\b[^>]*>").findAll(rels)) {
                if (attr(rel.value, "Id") == rid) {
                    val target = attr(rel.value, "Target") ?: continue
                    val clean = target.removePrefix("/").removePrefix("xl/")
                    return if (clean.startsWith("worksheets/")) "xl/$clean" else "xl/$clean"
                }
            }
        }
        return "xl/worksheets/sheet${index + 1}.xml"
    }

    /** **الصفوف بالبث**: كل صف بيوصل لوحده، والأعمدة الفاضية بتتحول لـ`""`. */
    fun rows(open: () -> java.io.InputStream, sheetIndex: Int, onRow: (List<String>) -> Unit) {
        val shared = sharedStrings(open)
        val path = sheetPath(open, sheetIndex)
        val input = ZipInputStream(open())
        try {
            var e = input.nextEntry
            while (e != null && e.name != path) e = input.nextEntry
            if (e == null) return
            parseSheet(java.io.BufferedReader(java.io.InputStreamReader(input, Charsets.UTF_8), 1 shl 16), shared, onRow)
        } finally {
            input.close()
        }
    }

    private fun sharedStrings(open: () -> java.io.InputStream): List<String> {
        val xml = entry(open, "xl/sharedStrings.xml") ?: return emptyList()
        val out = ArrayList<String>()
        for (si in Regex("<si\\b[^>]*>(.*?)</si>", RegexOption.DOT_MATCHES_ALL).findAll(xml)) {
            val texts = Regex("<t\\b[^>]*>(.*?)</t>", RegexOption.DOT_MATCHES_ALL).findAll(si.groupValues[1])
            out.add(texts.joinToString("") { unescape(it.groupValues[1]) })
        }
        return out
    }

    private fun entry(open: () -> java.io.InputStream, name: String): String? {
        val input = ZipInputStream(open())
        try {
            var e = input.nextEntry
            while (e != null) {
                if (e.name == name) return input.readBytes().toString(Charsets.UTF_8)
                e = input.nextEntry
            }
            return null
        } finally {
            input.close()
        }
    }

    /** قراءة شيت XML حرف وراء حرف: مفيش DOM ومفيش تحميل للشيت كله. */
    private fun parseSheet(r: java.io.Reader, shared: List<String>, onRow: (List<String>) -> Unit) {
        val buf = java.io.PushbackReader(r, 2)
        val cells = ArrayList<String>()
        var col = -1
        var rowHasCells = false
        var cellType: String? = null
        var inValue = false
        var inInline = false
        val text = StringBuilder()

        fun flushCell() {
            if (col < 0) return
            while (cells.size <= col) cells.add("")
            cells[col] = text.toString()
            text.setLength(0)
        }

        while (true) {
            val c = buf.read()
            if (c < 0) break
            if (c != '<'.code) { if (inValue) text.append(c.toChar()); continue }
            val tag = StringBuilder()
            var d = buf.read()
            while (d >= 0 && d != '>'.code) { tag.append(d.toChar()); d = buf.read() }
            val t = tag.toString()
            when {
                t.startsWith("row") && !t.startsWith("row/") -> { cells.clear(); col = -1; rowHasCells = false }
                t == "/row" -> {
                    if (rowHasCells) onRow(ArrayList(cells))
                    cells.clear(); rowHasCells = false
                }
                t.startsWith("c ") || t == "c" -> {
                    val ref = attr(t, "r")
                    col = ref?.let { columnIndex(it) } ?: (col + 1)
                    cellType = attr(t, "t")
                    text.setLength(0)
                    rowHasCells = true
                }
                t == "/c" -> {
                    val raw = text.toString()
                    val v = when (cellType) {
                        "s" -> raw.trim().toIntOrNull()?.let { shared.getOrNull(it) } ?: ""
                        "inlineStr" -> raw
                        else -> raw
                    }
                    text.setLength(0)
                    text.append(v)
                    flushCell()
                }
                t == "v" -> inValue = true
                t == "/v" -> inValue = false
                t.startsWith("is") && !t.startsWith("is/") -> { inInline = true; inValue = true; text.setLength(0) }
                t == "/is" -> { inInline = false; inValue = false }
                t.startsWith("t") && !t.startsWith("t/") -> if (inInline || cellType == "inlineStr") inValue = true
                t == "/t" -> if (inInline) inValue = false
                t.startsWith("f") -> { /* معادلة: بناخد ناتجها من <v> */ }
            }
        }
    }

    /** `B7` إلى ١ (العمود B). */
    fun columnIndex(ref: String): Int {
        var n = 0
        var seen = false
        for (ch in ref) {
            if (ch.isLetter()) { n = n * 26 + (ch.uppercaseChar() - 'A' + 1); seen = true } else if (seen) break
        }
        return if (seen) n - 1 else -1
    }

    private fun attr(tag: String, name: String): String? =
        Regex("\\b" + Regex.escape(name) + "\\s*=\\s*\"([^\"]*)\"").find(tag)?.groupValues?.get(1)

    private fun unescape(s: String): String {
        if (!s.contains('&')) return s
        val sb = StringBuilder(s.length)
        var i = 0
        while (i < s.length) {
            val ch = s[i]
            if (ch == '&') {
                val end = s.indexOf(';', i)
                if (end > i) {
                    val ent = s.substring(i + 1, end)
                    val rep = when {
                        ent == "amp" -> "&"
                        ent == "lt" -> "<"
                        ent == "gt" -> ">"
                        ent == "quot" -> "\""
                        ent == "apos" -> "'"
                        ent.startsWith("#x") -> ent.drop(2).toIntOrNull(16)?.toChar()?.toString()
                        ent.startsWith("#") -> ent.drop(1).toIntOrNull()?.toChar()?.toString()
                        else -> null
                    }
                    if (rep != null) { sb.append(rep); i = end + 1; continue }
                }
            }
            sb.append(ch); i++
        }
        return sb.toString()
    }
}
