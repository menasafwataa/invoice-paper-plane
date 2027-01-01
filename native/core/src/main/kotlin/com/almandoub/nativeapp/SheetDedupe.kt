package com.almandoub.nativeapp

/**
 * **تكرار جوّه نفس الملف** (١ يناير ٢٠٢٧): خرائط المطابقة في الاستيراد بتتبني من القاعدة **مرة
 * واحدة قبل التشغيل**، فأي صف بيتعمل في نفس التشغيل ما كانتش الصفوف اللي بعده بتشوفه — فصفّين
 * متطابقين في نفس الملف كانوا بيتعملوا مرتين (صنفين أو عميلين بنفس الاسم، ومخزون مضاعف).
 *
 * الكلاس ده بيسجّل كل صف بيتعمل بمفتاح هويته، والصف اللي بعده بيلاقيه. المفاتيح بتوصل **مطبّعة**
 * من اللي بيستخدمه: `SheetImport.normalize` للاسم، و`PhoneNumbers.normalize` للتليفون.
 *
 * الهوية: الطرف = التليفون لو موجود وإلا الاسم · الصنف = الكود ← الباركود ← الاسم.
 * الترتيب ده مقصود: صفّين بنفس الاسم وتليفونين مختلفين هما طرفين، مش تكرار.
 */
class SheetDedupe {
    private val made = HashMap<String, String>()

    fun partyKey(phone: String?, name: String?): String? {
        val p = phone?.trim().orEmpty()
        if (p.isNotEmpty()) return "p:$p"
        val n = name?.trim().orEmpty()
        return if (n.isEmpty()) null else "n:$n"
    }

    fun itemKey(code: String?, barcode: String?, name: String?): String? {
        val c = code?.trim()?.lowercase().orEmpty()
        if (c.isNotEmpty()) return "c:$c"
        val b = barcode?.trim()?.lowercase().orEmpty()
        if (b.isNotEmpty()) return "b:$b"
        val n = name?.trim().orEmpty()
        return if (n.isEmpty()) null else "n:$n"
    }

    /** الـid اللي اتعمل قبل كده بنفس المفتاح، أو `null`. */
    fun find(key: String?): String? = key?.let { made[it] }

    /** تسجيل صف اتعمل دلوقتي — الصفوف اللي بعده في نفس الملف هتشوفه. */
    fun remember(key: String?, id: String) {
        if (!key.isNullOrBlank() && id.isNotBlank()) made.putIfAbsent(key, id)
    }

    /** عدد الصفوف المتسجّلة — للتشخيص والاختبار. */
    val size: Int get() = made.size
}
