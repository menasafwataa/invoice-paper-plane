package com.almandoub.nativeapp

/** Canonical phone text used by the native app's customer and supplier forms. */
object PhoneNumbers {
    /**
     * Removes spacing, hyphen and parentheses, maps Arabic numerals to ASCII, and
     * writes Egyptian numbers of national length in international +20 form. Short
     * numbers stay local. If a value contains letters, preserve them (and only remove the safe separators) so extensions or
     * preserve them (and only remove the safe separators) so extensions or
     * annotations are not silently lost.
     */
    fun normalize(raw: String?): String {
        if (raw.isNullOrBlank()) return ""
        val compact = buildString(raw.length) {
            for (ch in raw.trim()) {
                when {
                    ch.isWhitespace() || ch == '-' || ch == '\u2010' || ch == '\u2011' || ch == '\u2012' ||
                        ch == '\u2013' || ch == '\u2014' || ch == '(' || ch == ')' -> Unit
                    ch.isDigit() -> {
                        val digit = Character.getNumericValue(ch)
                        if (digit in 0..9) append(('0'.code + digit).toChar()) else append(ch)
                    }
                    else -> append(ch)
                }
            }
        }
        if (compact.isEmpty()) return ""
        if (compact.any { it.isLetter() }) return compact

        val hasPlus = compact.startsWith('+')
        val digits = compact.filter { it in '0'..'9' }
        if (digits.isEmpty()) return if (hasPlus) "+" else ""

        if (!hasPlus && digits.startsWith("00") && digits.length > 2) return "+" + digits.substring(2)
        if (hasPlus) return "+$digits"
        if (digits.length == 12 && digits.startsWith("20")) return "+$digits"
        if (digits.length in 10..11 && digits.startsWith("0")) {
            return "+20" + digits.substring(1)
        }
        return digits
    }

    /** Phone strings used before normalization, for a non-blocking duplicate lookup. */
    internal fun legacyForms(normalized: String): List<String> {
        if (normalized.isBlank()) return emptyList()
        val digits = normalized.filter { it in '0'..'9' }
        val asciiForms = linkedSetOf(normalized, digits)
        if (normalized.startsWith("+20") && digits.length in 11..12) {
            asciiForms += "0" + digits.substring(2)
            asciiForms += "00" + digits
        }
        return asciiForms.flatMap { form ->
            listOf(form, localize(form, '٠'), localize(form, '۰'))
        }.distinct().filter { it.isNotBlank() }
    }

    private fun localize(value: String, zero: Char): String = buildString(value.length) {
        for (ch in value) append(if (ch in '0'..'9') (zero.code + ch.code - '0'.code).toChar() else ch)
    }
}
