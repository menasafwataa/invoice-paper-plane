package com.almandoub.nativeapp

/**
 * **الأمر الصوتي — من الكلام لبنود** (قرار مينا، ١ يناير ٢٠٢٧).
 *
 * الكلام المصري مش منظّم، فالمحلل بيدور على اللي يعرفه: أسماء الأصناف والعملاء اللي عند المستخدم
 * في البرنامج، والأرقام اللي حواليهم. وبيقرا كمان الصيغة اللي مينا طلبها: «صنف شاي كمية ٣ سعر ٢٥».
 *
 * قاعدتين من مينا بيحكمون الملف ده:
 * ١) **ما يخمّنش**: اللي مش مفهوم بيرجع في [VoiceOrder.unmatched] أو [VoiceOrder.questions]،
 *    والشاشة بتعرضه للمستخدم قبل أي حاجة.
 * ٢) **مافيش حفظ من الكلام**: المحلل بيرجّع اقتراحات بس، والشاشة اللي المستخدم بيأكد فيها.
 *
 * الملف ده **Kotlin عادي من غير أندرويد** — بيتستّ على الـJVM من غير تليفون.
 */

/** صنف من المخزن — الاسم اللي المستخدم شايفه في البرنامج. */
data class VoiceProduct(val id: String, val name: String)

/** عميل أو مورد مسجّل. */
data class VoiceParty(val id: String, val name: String)

/** الدفع اللي اتقال في الكلام. */
enum class VoicePayment(val label: String) {
    CASH("نقدي"),
    CREDIT("آجل"),
}

/**
 * بند مقترح من الكلام.
 *
 * [price] فاضية معناها «سعر الصنف من البرنامج» (نفس اللي بيحصل لما المستخدم يختار الصنف بإيده)،
 * مش صفر. و[unit] هي الوحدة اللي اتقالت («كرتونة»، «كيس») وبتتطابق مع وحدات الصنف في الشاشة.
 */
data class VoiceLine(
    val productId: String,
    val name: String,
    val qty: Double,
    val price: Double? = null,
    /** الكمية اتقالت فعلًا؟ لو لأ، دي واحد افتراضي والشاشة بتوريه للمستخدم. */
    val qtySpoken: Boolean = false,
    val unit: String? = null,
)

/**
 * الطلب كله زي ما المحلل فهمه.
 *
 * [unmatched] أسماء اتقالت ومالهاش صنف في المخزن، و[questions] كل حاجة المحلل مش متأكد منها.
 * الاتنين بيتعرضوا للمستخدم قبل ما يضيف أي سطر.
 */
data class VoiceOrder(
    val customerId: String? = null,
    val customerName: String? = null,
    /** اسم عميل اتقال ومش مسجّل في البرنامج — الشاشة بتقوله للمستخدم قبل ما تكتبه. */
    val customerSpoken: String? = null,
    val payment: VoicePayment? = null,
    val lines: List<VoiceLine> = emptyList(),
    val unmatched: List<String> = emptyList(),
    val questions: List<String> = emptyList(),
) {
    /** مفيش بنود مفهومة — الشاشة بتقول للمستخدم يعيد أو يكتب بنفسه. */
    val hasLines: Boolean get() = lines.isNotEmpty()
}

/**
 * **المحلل**: كلام → [VoiceOrder]. مفيش أي حالة مخزّنة، فبينفع يتنادى على أي خيط.
 */
object VoiceOrderParser {

    private val SPACES = Regex("\\s+")
    private val DIACRITICS = Regex("[\\u064B-\\u065F\\u0670\\u0640]")
    private val PUNCT = Regex("[.,!?؟،؛:;'\"()\\[\\]{}«»<>/\\\\|*+]")

    /** الأرقام اللي بتتقال بالكلام، والشكلين اللي الواحد بيتكتب بيهم. */
    private val NUMBER_WORDS: Map<String, Double> = mapOf(
        "واحد" to 1.0, "واحده" to 1.0,
        "اتنين" to 2.0, "اثنين" to 2.0, "تنين" to 2.0,
        "تلاته" to 3.0, "ثلاثه" to 3.0, "تلات" to 3.0, "ثلاث" to 3.0,
        "اربعه" to 4.0, "اربع" to 4.0,
        "خمسه" to 5.0, "خمس" to 5.0,
        "سته" to 6.0, "ست" to 6.0,
        "سبعه" to 7.0, "سبع" to 7.0,
        "تمانيه" to 8.0, "تمنيه" to 8.0, "ثمانيه" to 8.0,
        "تسعه" to 9.0, "تسع" to 9.0,
        "عشره" to 10.0, "عشر" to 10.0,
        "حداشر" to 11.0, "احداشر" to 11.0,
        "اتناشر" to 12.0, "اثناشر" to 12.0,
        "تلاتاشر" to 13.0, "ثلاثتاشر" to 13.0,
        "اربعتاشر" to 14.0, "خمستاشر" to 15.0, "ستاشر" to 16.0,
        "سبعتاشر" to 17.0, "تمنتاشر" to 18.0, "تمانتاشر" to 18.0, "تسعتاشر" to 19.0,
        "عشرين" to 20.0, "تلاتين" to 30.0, "ثلاثين" to 30.0, "اربعين" to 40.0,
        "خمسين" to 50.0, "ستين" to 60.0, "سبعين" to 70.0,
        "تمانين" to 80.0, "تمنين" to 80.0, "ثمانين" to 80.0, "تسعين" to 90.0,
        "ميه" to 100.0, "مايه" to 100.0, "مئه" to 100.0, "مائه" to 100.0,
        "ميتين" to 200.0, "متين" to 200.0,
        "تلتميه" to 300.0, "ربعميه" to 400.0, "خمسميه" to 500.0, "ستميه" to 600.0,
        "سبعميه" to 700.0, "تمنميه" to 800.0, "تسعميه" to 900.0,
        "الف" to 1000.0, "الاف" to 1000.0, "الفين" to 2000.0,
        "نص" to 0.5, "ربع" to 0.25,
    )

    /** «تلاتين **الف**» = ٣٠٠٠٠: الرقم اللي قبلها بيتضرب فيها. */
    private val THOUSAND: Map<String, Double> = mapOf("الف" to 1000.0, "الاف" to 1000.0)

    /** كلمة «صنف» بتقفل البند اللي قبلها — الرقم اللي بعدها مش بتاع اللي قبلها. */
    private val LINE_MARKERS = setOf("صنف", "صنفين", "اصناف", "الاصناف")

    private val QTY_WORDS = setOf("كميه", "كميات", "عدد", "×", "x")
    private val PRICE_WORDS = setOf("سعر", "سعرها", "بسعر", "ب", "بقيمه", "بكام")
    private val CURRENCY = setOf("جنيه", "جينه", "جنية", "قرش", "قروش", "ريال")
    private val UNIT_WORDS = setOf(
        "قطعه", "حبه", "كيس", "كرتونه", "علبه", "شده", "باكت", "كيلو", "لتر",
        "متر", "دسته", "ربطه", "جركن", "عبوه", "كرتون",
    )

    /** كلام مالوش لازمة في الطلب. */
    private val FILLER = setOf(
        "فاتوره", "بيع", "طلب", "طلبية", "اوردر", "جديد", "جديده", "عايز", "عايزه",
        "اعمل", "اضف", "ضيف", "لي", "ل", "من", "علي", "مع", "ثم", "و", "في", "كام",
        "صنف", "صنفين", "اصناف", "الاصناف", "بتاع", "بتاعت", "عشان", "لو", "ده", "دي",
        "بقى", "تمام", "كمان", "برضه", "اللي", "هو", "هي", "فقط", "بس", "يا", "ممكن",
        "فيها", "فيه", "فيهم", "بتاعهم", "الطلب", "طلبي",
    )

    private enum class NumKind { QTY, PRICE }

    private data class Span(val start: Int, val end: Int, val product: VoiceProduct)

    // ————————————————————— التنضيف —————————————————————

    /** الأرقام العربي والفارسي بتتحول لإنجليزي، والتشكيل والترقيم بيتشالوا، والمسافات بتتوحّد. */
    fun normalizeSpeech(text: String): String {
        var s = java.text.Normalizer.normalize(text, java.text.Normalizer.Form.NFKC)
        val sb = StringBuilder(s.length)
        for (ch in s) {
            when {
                ch in '\u0660'..'\u0669' -> sb.append(('0' + (ch - '\u0660')))
                ch in '\u06F0'..'\u06F9' -> sb.append(('0' + (ch - '\u06F0')))
                ch == '\u066B' -> sb.append('.')
                ch == '\u066C' -> Unit
                else -> sb.append(ch)
            }
        }
        s = DIACRITICS.replace(sb.toString(), "")
        // النقطة بين رقمين بتتحفظ (١٫٥ و1.25)، والترقيم التاني بيتشال.
        s = Regex("(\\d)[.,](\\d)").replace(s, "$1\u0000$2")
        s = PUNCT.replace(s, " ")
        s = s.replace("\u0000", ".")
        return SPACES.replace(s, " ").trim().lowercase()
    }

    /** مفتاح الاسم: «بامية بسمة» و«باميه بسمه» و«أحمد» و«احمد» واحد. */
    fun nameKey(text: String): String {
        var s = java.text.Normalizer.normalize(text, java.text.Normalizer.Form.NFKC)
        s = DIACRITICS.replace(s, "")
        val sb = StringBuilder(s.length)
        for (ch in s) {
            when (ch) {
                'أ', 'إ', 'آ', 'ٱ' -> sb.append('ا')
                'ة' -> sb.append('ه')
                'ى' -> sb.append('ي')
                else -> sb.append(ch)
            }
        }
        return SPACES.replace(sb.toString().trim().lowercase(), " ")
    }

    /** كلمات الكلام اللي تستاهل ندور بيها على صنف أو عميل في القاعدة. */
    fun contentWords(text: String, limit: Int = 12): List<String> {
        val out = LinkedHashSet<String>()
        for (t in tokensOf(text)) {
            val k = nameKey(t)
            if (k.length < 2 || isNoise(k) || numberAt(listOf(t), 0) != null) continue
            out.add(t)
            if (t.startsWith("ال") && t.length > 3) out.add(t.substring(2))
            if (out.size >= limit) break
        }
        return out.toList()
    }

    private fun tokensOf(text: String): List<String> {
        val normalized = normalizeSpeech(text).replace("×", " × ")
        val out = ArrayList<String>()
        for (raw in normalized.split(" ")) {
            if (raw.isEmpty()) continue
            // «ب٢٥» و«ل٣»: الحرف الملزوق بيتفصل عن الرقم عشان الرقم يتقري.
            if (raw.length > 2 && (raw[0] == 'ب' || raw[0] == 'ل') && raw[1].isDigit()) {
                out.add(raw.substring(0, 1))
                out.add(raw.substring(1))
            } else {
                out.add(raw)
            }
        }
        return out
    }

    private fun isNoise(key: String): Boolean =
        key in FILLER || key in QTY_WORDS || key in PRICE_WORDS || key in UNIT_WORDS || key in CURRENCY

    // ————————————————————— القراءة —————————————————————

    fun parse(
        text: String,
        parties: List<VoiceParty> = emptyList(),
        products: List<VoiceProduct> = emptyList(),
    ): VoiceOrder {
        val tokens = tokensOf(text)
        if (tokens.isEmpty()) {
            return VoiceOrder(questions = listOf("مسمعتش حاجة — دوس المايك وقول مثلاً: صنف شاي كمية ٣ سعر ٢٥"))
        }
        val used = BooleanArray(tokens.size)
        val questions = ArrayList<String>()

        val payment = readPayment(tokens, used)
        var customer = readCustomer(tokens, used, parties)
        val spans = findProducts(tokens, used, products, questions)
        // الاسم الأول للعميل بعد الأصناف: كلمة زي «شاي» لو صنف، الصنف هو اللي يكسب.
        if (customer.first == null) customer = readCustomerFirstWord(tokens, used, parties)

        // **مرحلتين مقصودتين**: الأول نقرا اللي قبل كل اسم (كمية ووحدة)، وبعدين اللي بعده.
        // لو بند قرا اللي بعده على طول، رقم زي «٢ شاي و٣ سكر» كان الـ٣ يتقرا سعر للشاي.
        val states = spans.map { LineState(it) }
        val lookbacks = spans.map { lookbackStart(tokens, it) }
        for (index in states.indices) readBefore(tokens, used, states[index], lookbacks[index])
        for (index in states.indices) {
            val nextStart = spans.getOrNull(index + 1)
                ?.let { maxOf(spans[index].end, lookbacks[index + 1]) }
                ?: tokens.size
            readAfter(tokens, used, states[index], nextStart)
        }
        val lines = states.map { finishLine(it, questions) }

        // اسم العميل اللي اتقال بيتشال قبل ما نعدّ اللي فاضل، عشان ما يتحسبش «صنف مش موجود».
        val spokenCustomer = readSpokenCustomer(tokens, used, customer.first, questions)
        val unmatched = readLeftovers(tokens, used, questions)
        if (lines.isEmpty() && unmatched.isEmpty() && questions.isEmpty()) {
            questions.add("مفهمتش صنف ولا كمية — قول مثلاً: صنف شاي كمية ٣ سعر ٢٥")
        }
        return VoiceOrder(
            customerId = customer.first,
            customerName = customer.second,
            customerSpoken = spokenCustomer,
            payment = payment,
            lines = lines,
            unmatched = unmatched,
            questions = questions,
        )
    }

    private fun readPayment(tokens: List<String>, used: BooleanArray): VoicePayment? {
        var payment: VoicePayment? = null
        for (i in tokens.indices) {
            when (nameKey(tokens[i])) {
                "اجل", "تقسيط", "دين" -> {
                    payment = VoicePayment.CREDIT
                    used[i] = true
                }
                "نقدي", "كاش", "فوري", "كاشي" -> {
                    payment = VoicePayment.CASH
                    used[i] = true
                }
            }
        }
        return payment
    }

    private fun readCustomer(
        tokens: List<String>,
        used: BooleanArray,
        parties: List<VoiceParty>,
    ): Pair<String?, String?> {
        // أطول اسم الأول: «أحمد سيد» قبل «أحمد».
        val ordered = parties.sortedByDescending { nameKey(it.name).split(" ").count { w -> w.isNotEmpty() } }
        for (party in ordered) {
            val words = nameKey(party.name).split(" ").filter { it.isNotEmpty() }
            if (words.isEmpty()) continue
            val at = findSpan(tokens, used, words)
            if (at < 0) continue
            for (k in words.indices) used[at + k] = true
            return party.id to party.name
        }
        return null to null
    }

    /** «أحمد» لو عندك عميل واحد بس اسمه الأول أحمد — لو فيه اتنين، ما نختارش. */
    private fun readCustomerFirstWord(
        tokens: List<String>,
        used: BooleanArray,
        parties: List<VoiceParty>,
    ): Pair<String?, String?> {
        for (i in tokens.indices) {
            if (used[i]) continue
            val key = nameKey(tokens[i])
            if (key.length < 3 || isNoise(key)) continue
            val hits = parties.filter { tokenMatches(tokens[i], nameKey(it.name).split(" ").firstOrNull() ?: "") }
            if (hits.size == 1) {
                used[i] = true
                return hits.first().id to hits.first().name
            }
        }
        return null to null
    }

    /**
     * «فاتورة لأحمد»: اسم عميل اتقال ومش مسجّل. **ما بنعملوش عميل من نفسنا** — بيرجع في
     * [VoiceOrder.customerSpoken] والشاشة بتقوله للمستخدم قبل ما يكتبه في خانة العميل.
     */
    private fun readSpokenCustomer(
        tokens: List<String>,
        used: BooleanArray,
        matchedCustomerId: String?,
        questions: MutableList<String>,
    ): String? {
        if (matchedCustomerId != null) return null
        for (i in tokens.indices) {
            if (used[i]) continue
            val token = tokens[i]
            val glued = token.length >= 4 && token.startsWith("ل") && !isNoise(nameKey(token))
            val name = when {
                glued -> token.substring(1)
                nameKey(token) == "ل" && i + 1 < tokens.size && !used[i + 1] -> tokens[i + 1]
                else -> null
            } ?: continue
            if (nameKey(name).length < 3 || numberAt(listOf(name), 0) != null) continue
            used[i] = true
            if (!glued) used[i + 1] = true
            questions.add("مفيش عميل مسجّل باسم «" + name + "» — الاسم هيتكتب في خانة العميل، أو اختار عميل من القايمة.")
            return name
        }
        return null
    }

    /** مكان أول ظهور لاسم (كلمة بكلمة) في الكلام، أو `-1`. */
    private fun findSpan(tokens: List<String>, used: BooleanArray, words: List<String>): Int {
        if (words.isEmpty() || words.size > tokens.size) return -1
        for (start in 0..tokens.size - words.size) {
            var hit = true
            for (k in words.indices) {
                val at = start + k
                if (used[at] || !tokenMatches(tokens[at], words[k])) {
                    hit = false
                    break
                }
            }
            if (hit) return start
        }
        return -1
    }

    /** «الشاي» و«شاي» و«لأحمد» و«احمد» بيتطابقوا — الحروف الملزوقة في أول الكلمة مش بتفرق. */
    private fun tokenMatches(word: String, nameWord: String): Boolean {
        val key = nameKey(word)
        if (key == nameWord) return true
        if (key.length > nameWord.length && key.startsWith("ال") && key.substring(2) == nameWord) return true
        if (key.length == nameWord.length + 1) {
            val head = key.substring(0, 1)
            if ((head == "ل" || head == "ب" || head == "و") && key.substring(1) == nameWord) return true
        }
        return false
    }

    /**
     * الأصناف اللي اتقالت. الاسم الكامل الأول، وبعده الكلمة الواحدة اللي هي اسم صنف واحد بس.
     * الاسم اللي ينفع يكون أكتر من صنف **ما بيتختارش بالسكوت** — بيرجع سؤال.
     */
    private fun findProducts(
        tokens: List<String>,
        used: BooleanArray,
        products: List<VoiceProduct>,
        questions: MutableList<String>,
    ): List<Span> {
        val spans = ArrayList<Span>()
        if (products.isEmpty()) return spans

        val byName = LinkedHashMap<String, MutableList<VoiceProduct>>()
        for (p in products) {
            val key = nameKey(p.name)
            if (key.isEmpty()) continue
            byName.getOrPut(key) { ArrayList() }.add(p)
        }
        val ordered = byName.entries.sortedWith(
            compareByDescending<Map.Entry<String, MutableList<VoiceProduct>>> {
                it.key.split(" ").count { w -> w.isNotEmpty() }
            }.thenByDescending { it.key.length },
        )

        val claimed = HashSet<String>()
        for ((key, group) in ordered) {
            val words = key.split(" ").filter { it.isNotEmpty() }
            if (words.isEmpty()) continue
            val at = findSpan(tokens, used, words)
            if (at < 0) continue
            for (k in words.indices) used[at + k] = true
            if (group.size > 1) {
                questions.add("«" + group.first().name + "» فيه أكتر من صنف بنفس الاسم — قول اسمه بالكامل.")
                continue
            }
            val product = group.first()
            if (claimed.contains(product.id)) continue
            claimed.add(product.id)
            spans.add(Span(at, at + words.size, product))
        }

        // كلمة واحدة: اسم صنف كامل، أو أول كلمة في اسم صنف واحد بس («شاي» → «شاي العروسة»).
        for (i in tokens.indices) {
            if (used[i]) continue
            val key = nameKey(tokens[i])
            if (key.isEmpty() || isNoise(key)) continue
            val exact = byName[key]
            if (exact != null) {
                used[i] = true
                if (exact.size > 1) {
                    questions.add("«" + exact.first().name + "» فيه أكتر من صنف بنفس الاسم — قول اسمه بالكامل.")
                } else if (!claimed.contains(exact.first().id)) {
                    claimed.add(exact.first().id)
                    spans.add(Span(i, i + 1, exact.first()))
                }
                continue
            }
            val firstWord = products.filter {
                !claimed.contains(it.id) && nameKey(it.name).split(" ").firstOrNull() == key
            }
            if (firstWord.size == 1) {
                used[i] = true
                claimed.add(firstWord.first().id)
                spans.add(Span(i, i + 1, firstWord.first()))
            } else if (firstWord.size > 1) {
                used[i] = true
                val names = firstWord.take(3).joinToString(" · ") { it.name }
                questions.add("«" + tokens[i] + "» فيه أكتر من صنف بيبدأ بالكلمة دي (" + names + ") — قول اسمه كامل.")
            }
        }
        return spans.sortedBy { it.start }
    }

    /** بند واحد: الكمية والسعر والوحدة من الأرقام اللي حوالين اسم الصنف. */
    private class LineState(val span: Span) {
        var qty: Double? = null
        var qtySpoken = false
        var price: Double? = null
        var unit: String? = null
        var keywordUsed = false
        val bare = ArrayList<Double>()
    }

    /**
     * **بداية اللي قبل الاسم**: الرقم أو الوحدة اللي بيلزقوا في الاسم («٣ شاي» · «٢ كرتونة شاي»).
     * بترجع مكان أول كلمة بتاعة الاسم ده، والبند اللي قبله بيقف عندها — فمفيش رقم بيتحسب مرتين.
     */
    private fun lookbackStart(tokens: List<String>, span: Span): Int {
        var back = span.start - 1
        var looked = 0
        var start = span.start
        while (back >= 0 && looked < 2) {
            val key = nameKey(tokens[back])
            if (key in LINE_MARKERS) break
            if (key in UNIT_WORDS) {
                start = back
                back--
                looked++
                continue
            }
            if (isNoise(key)) break
            val number = numberAt(tokens, back)
            // الرقم اللي قبله «سعر» أو «كمية» بتاع البند اللي قبله، مش كمية للاسم ده.
            if (number != null && back + number.second <= span.start && keywordKind(tokens, back) == null) {
                start = back
            }
            break
        }
        return start
    }

    /** **اللي قبل الاسم**: الكمية والوحدة اللي بيلزقوا فيه. */
    private fun readBefore(tokens: List<String>, used: BooleanArray, state: LineState, from: Int) {
        var i = from
        while (i < state.span.start) {
            if (used[i]) {
                i++
                continue
            }
            val key = nameKey(tokens[i])
            if (key in UNIT_WORDS) {
                if (state.unit == null) state.unit = tokens[i]
                used[i] = true
                i++
                continue
            }
            val number = numberAt(tokens, i)
            if (number != null && i + number.second <= state.span.start) {
                state.qty = number.first
                state.qtySpoken = true
                for (x in 0 until number.second) used[i + x] = true
                i += number.second
                continue
            }
            i++
        }
    }

    /** **اللي بعد الاسم** لحد الصنف اللي بعده: «كمية ٣ سعر ٢٥» و«٣ ٢٥» و«كرتونة». */
    private fun readAfter(tokens: List<String>, used: BooleanArray, state: LineState, nextStart: Int) {
        var i = state.span.end
        while (i < nextStart) {
            if (used[i]) {
                i++
                continue
            }
            val key = nameKey(tokens[i])
            if (state.unit == null && key in UNIT_WORDS) state.unit = tokens[i]
            val number = numberAt(tokens, i)
            if (number == null) {
                i++
                continue
            }
            if (i + number.second > nextStart) break
            when (keywordKind(tokens, i)) {
                NumKind.QTY -> {
                    state.keywordUsed = true
                    if (state.qty == null) {
                        state.qty = number.first
                        state.qtySpoken = true
                    } else {
                        state.bare.add(number.first)
                    }
                }
                NumKind.PRICE -> {
                    state.keywordUsed = true
                    if (state.price == null) state.price = number.first else state.bare.add(number.first)
                }
                null -> state.bare.add(number.first)
            }
            for (x in 0 until number.second) used[i + x] = true
            i += number.second
        }
    }

    /** يحوّل اللي اتقرا لبند — واللي مش واضح بيرجع سؤال بدل ما يتخمّن. */
    private fun finishLine(state: LineState, questions: MutableList<String>): VoiceLine {
        val bare = state.bare
        // رقم واحد لوحده بعد الاسم = الكمية (نفس قاعدة «٣ شاي»).
        val bareCount = bare.size
        if (state.qty == null && bare.isNotEmpty()) {
            state.qty = bare.removeAt(0)
            state.qtySpoken = true
        }
        if (state.price == null && bare.isNotEmpty()) state.price = bare.removeAt(0)
        if (!state.keywordUsed && bareCount >= 2) {
            questions.add("«" + state.span.product.name + "»: خدت أول رقم كمية والتاني سعر — اتأكد منهم في السطر.")
        }
        if (bare.isNotEmpty()) {
            questions.add(
                "«" + state.span.product.name + "»: فيه أرقام زيادة مش عارف هي إيه (" +
                    bare.joinToString("، ") { plainNumber(it) } + ") — ظبط السطر بنفسك.",
            )
        }
        return VoiceLine(
            productId = state.span.product.id,
            name = state.span.product.name,
            qty = state.qty ?: 1.0,
            price = state.price?.let { Money.round2(it) },
            qtySpoken = state.qtySpoken,
            unit = state.unit,
        )
    }

    /** رقم زي ما بيتقال: ٣ مش 3.0. */
    private fun plainNumber(v: Double): String =
        if (v == Math.floor(v) && !v.isInfinite()) v.toLong().toString() else String.format(java.util.Locale.US, "%.2f", v)

    /** نوع الرقم: قبله كلمة «كمية» ولا «سعر»، أو بعده «جنيه». */
    private fun keywordKind(tokens: List<String>, i: Int): NumKind? {
        for (step in 1..2) {
            val at = i - step
            if (at < 0) break
            val key = nameKey(tokens[at])
            if (key in QTY_WORDS) return NumKind.QTY
            if (key in PRICE_WORDS) return NumKind.PRICE
            if (!isNoise(key) && numberAt(tokens, at) == null) break
        }
        if (nameKey(tokens.getOrNull(i + 1) ?: "") in CURRENCY) return NumKind.PRICE
        return null
    }

    /**
     * الرقم عند الموضع ده وقيمته، وعدد الكلمات اللي خدها.
     * «٢٥» · «خمسة وعشرين» · «مية وخمسين» · «تلاتين الف» · «خمسة ونص» كلهم بيتقروا.
     */
    private fun numberAt(tokens: List<String>, i: Int): Pair<Double, Int>? {
        val token = tokens.getOrNull(i) ?: return null
        val digits = token.toDoubleOrNull()
        if (digits != null) {
            var value = digits
            var consumed = 1
            val mult = THOUSAND[nameKey(tokens.getOrNull(i + 1) ?: "")]
            if (mult != null && value in 1.0..999.0) {
                value *= mult
                consumed = 2
            }
            return value to consumed
        }
        val first = NUMBER_WORDS[nameKey(token)] ?: return null
        var value = first
        var consumed = 1
        // «مية وخمسة وعشرين» = ١٠٠ + ٥ + ٢٥ = ١٢٥ (الجمع هو اللي بيبني الرقم في العربي).
        while (true) {
            val next = tokens.getOrNull(i + consumed) ?: break
            if (!next.startsWith("و") || next.length < 2) break
            val add = NUMBER_WORDS[nameKey(next.substring(1))] ?: break
            value += add
            consumed++
        }
        val mult = THOUSAND[nameKey(tokens.getOrNull(i + consumed) ?: "")]
        if (mult != null && value in 1.0..999.0) {
            value *= mult
            consumed++
        }
        return value to consumed
    }

    /** الكلام اللي فاضل: أسماء اتقالت ومالهاش صنف في المخزن. */
    private fun readLeftovers(
        tokens: List<String>,
        used: BooleanArray,
        questions: MutableList<String>,
    ): List<String> {
        val out = ArrayList<String>()
        var group = ArrayList<String>()
        fun flush() {
            if (group.isEmpty()) return
            out.add(group.joinToString(" "))
            group = ArrayList()
        }
        for (i in tokens.indices) {
            if (used[i]) {
                flush()
                continue
            }
            val key = nameKey(tokens[i])
            if (key.isEmpty() || isNoise(key) || numberAt(tokens, i) != null) {
                flush()
                continue
            }
            group.add(tokens[i])
        }
        flush()
        for (name in out) questions.add("مش لاقي صنف «" + name + "» في المخزن — اتأكد من اسمه أو ضيفه الأول.")
        return out
    }
}

/**
 * **نقل الطلب من شاشة الصوت لشاشة الفاتورة**: نص واحد بدل تمرير أنواع بين شاشتين.
 * الفاتورة بتقراه، والشاشة اللي أنشأته هي اللي كتبته — مفيش حاجة تانية بتكتب فيه.
 */
object VoiceOrderCodec {

    fun encode(order: VoiceOrder): String {
        val root = org.json.JSONObject()
        order.customerId?.let { root.put("customerId", it) }
        order.customerName?.let { root.put("customerName", it) }
        order.customerSpoken?.let { root.put("customerSpoken", it) }
        order.payment?.let { root.put("payment", if (it == VoicePayment.CASH) "cash" else "credit") }
        val lines = org.json.JSONArray()
        for (line in order.lines) {
            val item = org.json.JSONObject()
            item.put("productId", line.productId)
            item.put("name", line.name)
            item.put("qty", line.qty)
            line.price?.let { item.put("price", it) }
            item.put("qtySpoken", line.qtySpoken)
            line.unit?.let { item.put("unit", it) }
            lines.put(item)
        }
        root.put("lines", lines)
        return root.toString()
    }

    fun decode(raw: String?): VoiceOrder? {
        if (raw.isNullOrBlank()) return null
        return try {
            val root = org.json.JSONObject(raw)
            val array = root.optJSONArray("lines") ?: org.json.JSONArray()
            val lines = ArrayList<VoiceLine>()
            for (i in 0 until array.length()) {
                val item = array.optJSONObject(i) ?: continue
                val id = item.optString("productId").takeIf { it.isNotEmpty() } ?: continue
                lines.add(
                    VoiceLine(
                        productId = id,
                        name = item.optString("name"),
                        qty = item.optDouble("qty", 1.0),
                        price = if (item.has("price")) item.optDouble("price") else null,
                        qtySpoken = item.optBoolean("qtySpoken", false),
                        unit = item.optString("unit").takeIf { it.isNotEmpty() },
                    ),
                )
            }
            VoiceOrder(
                customerId = root.optString("customerId").takeIf { it.isNotEmpty() },
                customerName = root.optString("customerName").takeIf { it.isNotEmpty() },
                customerSpoken = root.optString("customerSpoken").takeIf { it.isNotEmpty() },
                payment = when (root.optString("payment")) {
                    "cash" -> VoicePayment.CASH
                    "credit" -> VoicePayment.CREDIT
                    else -> null
                },
                lines = lines,
            )
        } catch (e: Throwable) {
            null
        }
    }
}
