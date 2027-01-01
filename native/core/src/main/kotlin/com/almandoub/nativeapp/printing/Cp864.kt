package com.almandoub.nativeapp.printing

/**
 * **صفحة العربي في الطابعة (CP864 / `ESC t 22`)** — بتحويل الحروف لبايتات الصفحة.
 *
 * اللي اتأكدنا منه من الجدول نفسه (مش تخمين): الصفحة دي فيها الحروف العربية **منفصلة** (وأشكال
 * نهائية)، ومفيش فيها أشكال أول الكلمة ولا وسطها، وناقصة حروف شائعة زي أ · إ · ئ. يعني العربي
 * المكتوب بالصفحة دي بيطلع مقطّع، وممكن تنقص حروف. عشان كده العربي بيطلع **صورة** افتراضيًا،
 * والصفحة دي بتتنادي بس لما المندوب يختارها (طابعة بتوصل الحروف بنفسها) أو للنص اللاتيني.
 */
object Cp864 {

    private val charToByte: Map<Char, Int> = buildMap {
        for (b in 0..255) {
            val c = Cp864Table.BYTE_TO_CHAR[b]
            if (c == '\u0000') continue
            if (!containsKey(c)) put(c, b)
        }
    }

    /** بايت الحرف، أو null لو الصفحة مش شايلاه. */
    fun byteOf(ch: Char): Int? {
        charToByte[ch]?.let { return it }
        Cp864Table.ISOLATED_FORM[ch]?.let { return charToByte[it] }
        return null
    }

    /**
     * يحوّل نص لبايتات الصفحة، أو **null** لو فيه حرف واحد مش موجود في الصفحة.
     * لام + ألف بتتحوّل للشكل الواحد اللي في الصفحة (FEFB / FEF7 / FEF5).
     */
    fun encode(text: String): ByteArray? {
        val out = java.io.ByteArrayOutputStream(text.length)
        var i = 0
        while (i < text.length) {
            val c = text[i]
            if (c == '\u0644' && i + 1 < text.length) {
                val ligature = when (text[i + 1]) {
                    '\u0627' -> 0x9D // لا  (FEFB)
                    '\u0623' -> 0x99 // لأ  (FEF7)
                    '\u0622' -> 0xF9 // لآ  (FEF5)
                    else -> null
                }
                if (ligature != null) {
                    out.write(ligature)
                    i += 2
                    continue
                }
            }
            val b = byteOf(c) ?: return null
            out.write(b)
            i++
        }
        return out.toByteArray()
    }

    fun canEncode(text: String): Boolean = encode(text) != null

    /** فيه حرف عربي محتاج وصل (شكل أول/وسط) — الصفحة مش بتشيله. */
    fun needsJoining(text: String): Boolean = text.any { isArabicLetter(it) }

    fun isArabicLetter(c: Char): Boolean =
        c in '\u0621'..'\u064A' || c in '\u0660'..'\u0669' || c == '\u0640'
}
