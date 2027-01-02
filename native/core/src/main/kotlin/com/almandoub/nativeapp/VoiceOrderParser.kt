package com.almandoub.nativeapp

/**
 * **قراءة جملة الطلب المصري** (٢ يناير ٢٠٢٧): «عشرين كرتونة ملوخية بسعر مية وعشرين» →
 * كمية ٢٠ · صنف «ملوخية» · سعر ١٢٠. و«ضيف تلاتة زيت وسعرهم خمسة» → ٣ · زيت · ٥.
 *
 * كل ده **قراءة نص** — مفيش أي شبكة ولا قاعدة هنا، فممكن يتست من غير أندرويد.
 * اللي مش مفهوم بيرجع `null` في الحقل بتاعه، والشاشة اللي بتعرض التأكيد بتسيب المستخدم يصحّح.
 */
object VoiceOrderParser {

    data class Parsed(
        val product: String,
        val qty: Double?,
        val price: Double?,
        /** النص اللي اتقرا منه — بيتعرض في شاشة التأكيد عشان المستخدم يشوف الأصل. */
        val source: String = "",
    )

    /** كلمات بتتقال في الجملة ومش جزء من اسم الصنف. */
    private val fillers = setOf(
        "ضيف", "أضف", "اضف", "زود", "حط", "عايز", "عاوز", "محتاج", "ليا", "لي",
        "من", "في", "على", "بـ", "ب", "ال", "يا",
        "كرتونة", "كرتونه", "كرتون", "كيس", "شكارة", "شكاره", "علبة", "علبه", "عبوة", "عبوه",
        "حبة", "حبه", "قطعة", "قطعه", "وحدة", "وحده", "دستة", "دسته",
        "بسعر", "سعر", "سعرهم", "سعرها", "بسعرهم", "بسعرها", "وسعرهم", "وسعرها", "و", "بس",
        "جنيه", "جنية", "ج", "م", "قرش",
    )

    /** الأرقام المصرية — مفردة ومركبة. */
    private val ones = mapOf(
        "صفر" to 0.0, "واحد" to 1.0, "واحدة" to 1.0, "اتنين" to 2.0, "تنين" to 2.0, "اثنين" to 2.0,
        "تلاتة" to 3.0, "تلاته" to 3.0, "ثلاثة" to 3.0, "أربعة" to 4.0, "اربعة" to 4.0, "اربعه" to 4.0,
        "خمسة" to 5.0, "خمسه" to 5.0, "ستة" to 6.0, "سته" to 6.0, "سبعة" to 7.0, "سبعه" to 7.0,
        "تمانية" to 8.0, "تمانيه" to 8.0, "ثمانية" to 8.0, "تسعة" to 9.0, "تسعه" to 9.0,
        "عشرة" to 10.0, "عشره" to 10.0,
    )
    private val tens = mapOf(
        "عشرين" to 20.0, "تلاتين" to 30.0, "ثلاثين" to 30.0, "اربعين" to 40.0, "أربعين" to 40.0,
        "خمسين" to 50.0, "ستين" to 60.0, "سبعين" to 70.0, "تمانين" to 80.0, "ثمانين" to 80.0,
        "تسعين" to 90.0,
    )
    private val teens = mapOf(
        "حداشر" to 11.0, "اتناشر" to 12.0, "تلاتاشر" to 13.0, "أربعتاشر" to 14.0, "اربعتاشر" to 14.0,
        "خمستاشر" to 15.0, "ستاشر" to 16.0, "سبعتاشر" to 17.0, "تمنتاشر" to 18.0, "تسعتاشر" to 19.0,
    )
    private val bigs = mapOf(
        "مية" to 100.0, "ميه" to 100.0, "ميتين" to 200.0, "ميتيين" to 200.0,
        "ألف" to 1000.0, "الف" to 1000.0, "آلاف" to 1000.0,
    )
    private val fractions = mapOf("نص" to 0.5, "ربع" to 0.25)

    /** هل الكلمة رقم؟ ولو أيوه قيمته. */
    fun number(word: String): Double? {
        // «مية وعشرين» بتيجي كلمة واحدة — بنفصلها ونجمع
        val spaced = word.trim().split(Regex("[\\s]+")).filter { it.isNotBlank() }
        if (spaced.size > 1) return number(spaced)
        val w = word.trim().removePrefix("و").replace("ـ", "")
        if (w.isEmpty()) return null
        w.toDoubleOrNull()?.let { return it }
        fractions[w]?.let { return it }
        ones[w]?.let { return it }
        tens[w]?.let { return it }
        teens[w]?.let { return it }
        bigs[w]?.let { return it }
        // «مية وعشرين» بتيجي كلمة واحدة بعد التقسيم على «و» في بعض الأحيان
        return null
    }

    /**
     * رقم من كلمة أو أكتر: «مية وعشرين» = ١٢٠ · «تلاتة» = ٣ · «١٢٠» = ١٢٠.
     * بيجمع المتتالي: مية + عشرين = ١٢٠، ألف + ميتين = ١٢٠٠.
     */
    fun number(parts: List<String>): Double? {
        if (parts.isEmpty()) return null
        var total = 0.0
        var seen = false
        for (p in parts) {
            val v = number(p) ?: return null
            total += v
            seen = true
        }
        return if (seen) Money.round2(total) else null
    }

    fun parse(text: String): Parsed {
        val raw = text.trim()
        if (raw.isEmpty()) return Parsed("", null, null, raw)
        // «مية وعشرين» → مية + عشرين (بنفصل الواو اللي جوّه الكلمة)
        val tokens = raw.split(Regex("[\\s،,.]+")).filter { it.isNotBlank() }
        val flat = ArrayList<String>()
        for (t in tokens) {
            val clean = t.trim()
            if (clean.length > 2 && clean.startsWith("و") && number(clean) == null && number(clean.drop(1)) != null) {
                flat.add("و")
                flat.add(clean.drop(1))
            } else flat.add(clean)
        }

        // السعر: اللي بعد «بسعر» / «سعرهم» / «سعرها»
        var price: Double? = null
        var priceIdx = -1
        for (i in flat.indices) {
            val w = flat[i].removePrefix("و")
            if (w == "بسعر" || w == "سعر" || w == "سعرهم" || w == "سعرها" || w == "بسعرهم" || w == "بسعرها") {
                val nums = ArrayList<String>()
                var j = i + 1
                while (j < flat.size) {
                    val cand = flat[j]
                    if (cand == "و" || number(cand) != null) { if (cand != "و") nums.add(cand) } else break
                    j++
                }
                val v = number(nums)
                if (v != null) { price = v; priceIdx = i }
                break
            }
        }

        // الكمية: أول رقم قبل السعر
        var qty: Double? = null
        var qtyIdx = -1
        val limit = if (priceIdx >= 0) priceIdx else flat.size
        for (i in 0 until limit) {
            if (flat[i] == "و") continue
            val v = number(flat[i])
            if (v != null) { qty = v; qtyIdx = i; break }
        }

        // الصنف: الكلمات اللي مش أرقام ولا حشو ولا جزء من السعر
        val name = ArrayList<String>()
        for (i in flat.indices) {
            if (priceIdx >= 0 && i >= priceIdx) break
            if (i == qtyIdx) continue
            val w = flat[i]
            if (w == "و") continue
            if (number(w) != null) continue
            if (fillers.contains(w.removePrefix("و"))) continue
            name.add(w)
        }
        return Parsed(name.joinToString(" ").trim(), qty, price, raw)
    }
}
