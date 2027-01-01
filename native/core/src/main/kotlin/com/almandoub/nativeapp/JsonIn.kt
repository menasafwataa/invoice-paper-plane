package com.almandoub.nativeapp

import com.almandoub.nativeapp.backup.BackupLimits
import org.json.JSONArray
import org.json.JSONObject
import java.io.Reader

/**
 * قارئ JSON سريع بيقرا من الملف قطعة قطعة، مش بيحمّل الملف كله في الذاكرة.
 *
 * ليه مكتوب بإيدنا: `android.util.JsonReader` موجود على أندرويد بس، و`org.json` بيحمّل الملف كله
 * في شجرة كائنات (ملف ٥٥ ميجا يبقى ٤٠٠+ ميجا في الرام). القارئ ده بيشتغل في أندرويد وفي الـJVM
 * بنفس الكود، وبيبني صف واحد في المرة.
 */
class JsonIn(private val r: Reader) {

    private val buf = CharArray(1 shl 16)
    private var len = 0
    private var pos = 0
    private val stack = ArrayList<Char>()

    private fun fill(): Boolean {
        if (pos < len) return true
        len = r.read(buf)
        pos = 0
        return len > 0
    }

    private fun peek(): Int = if (fill()) buf[pos].code else -1
    private fun next(): Int = if (fill()) buf[pos++].code else -1

    private fun ws() {
        while (true) {
            val c = peek()
            if (c == 32 || c == 10 || c == 13 || c == 9) pos++ else return
        }
    }

    private fun expect(ch: Char) {
        ws()
        val c = next()
        if (c != ch.code) throw IllegalStateException("متوقع '$ch' ولقى '${c.toChar()}'")
    }

    fun beginObject() { push('{'); stack.add('}') }
    fun beginArray() { push('['); stack.add(']') }

    /**
     * **حد للعمق** (١ يناير ٢٠٢٧): `value()` بتنادي نفسها مع كل `{` أو `[`، فملف فيه
     * `[[[[[…` عميق بيرمي `StackOverflowError` — خطأ مش بيتصلح، وبيوقّف الاستيراد كله.
     * أي ملف نسخة حقيقي أقصى عمق فيه ٤ (جدول ← صف ← كائن ← قيمة)، و٣٢ سقف واسع.
     */
    private fun push(ch: Char) {
        if (stack.size >= BackupLimits.MAX_JSON_DEPTH) {
            throw IllegalStateException("الملف متداخل أعمق من المسموح (${BackupLimits.MAX_JSON_DEPTH} مستوى)")
        }
        expect(ch)
    }

    fun endObject() { expect('}'); stack.removeAt(stack.size - 1) }
    fun endArray() { expect(']'); stack.removeAt(stack.size - 1) }

    /** في كائن: فيه اسم جاي؟ في مصفوفة: فيه عنصر جاي؟ */
    fun hasNext(): Boolean {
        ws()
        val c = peek()
        if (c == ','.code) { pos++; ws() }
        val close = stack.last()
        return peek() != close.code
    }

    fun nextName(): String {
        val v = readString()
        ws()
        expect(':')
        return v
    }

    fun nextString(): String = readString()

    fun nextNumber(): Any {
        ws()
        val sb = StringBuilder()
        while (true) {
            val c = peek()
            if (c == -1 || c == ','.code || c == '}'.code || c == ']'.code || c == 32 || c == 10 || c == 13 || c == 9) break
            if (sb.length >= BackupLimits.MAX_STRING_CHARS) {
                throw IllegalStateException("الملف فيه رقم أطول من المسموح")
            }
            sb.append(next().toChar())
        }
        val s = sb.toString()
        return s.toLongOrNull() ?: s.toDoubleOrNull() ?: s
    }

    fun nextBoolean(): Boolean {
        ws()
        return when (peek()) {
            't'.code -> { repeat(4) { next() }; true }
            'f'.code -> { repeat(5) { next() }; false }
            else -> throw IllegalStateException("متوقع boolean")
        }
    }

    fun nextNull() {
        ws()
        repeat(4) { next() }
    }

    /** يقرا أي قيمة ويرجّعها ككائن org.json. */
    fun value(): Any {
        ws()
        return when (peek()) {
            '{'.code -> {
                val o = JSONObject()
                beginObject()
                while (hasNext()) {
                    val n = nextName()
                    o.put(n, value())
                }
                endObject()
                o
            }
            '['.code -> {
                val a = JSONArray()
                beginArray()
                while (hasNext()) a.put(value())
                endArray()
                a
            }
            '"'.code -> readString()
            't'.code, 'f'.code -> nextBoolean()
            'n'.code -> { nextNull(); JSONObject.NULL }
            else -> nextNumber()
        }
    }

    private fun readString(): String {
        ws()
        val c = next()
        if (c != '"'.code) throw IllegalStateException("متوقع نص")
        val sb = StringBuilder()
        while (true) {
            val ch = next()
            when (ch) {
                -1 -> throw IllegalStateException("الملف خلص والنص مفتوح")
                '"'.code -> return sb.toString()
                '\\'.code -> when (val e = next()) {
                    '"'.code -> sb.append('"')
                    '\\'.code -> sb.append('\\')
                    '/'.code -> sb.append('/')
                    'b'.code -> sb.append('\b')
                    'f'.code -> sb.append('\u000C')
                    'n'.code -> sb.append('\n')
                    'r'.code -> sb.append('\r')
                    't'.code -> sb.append('\t')
                    'u'.code -> {
                        val hex = StringBuilder()
                        repeat(4) { hex.append(next().toChar()) }
                        sb.append(hex.toString().toInt(16).toChar())
                    }
                    else -> throw IllegalStateException("escape غير معروف: ${e.toChar()}")
                }
                else -> {
                    // **حد للنص الواحد**: نص واحد بحجم جيجا مش بيانات شغل — بيوقف الرام.
                    if (sb.length >= BackupLimits.MAX_STRING_CHARS) {
                        throw IllegalStateException("الملف فيه نص أطول من المسموح (${BackupLimits.MAX_STRING_CHARS} حرف)")
                    }
                    sb.append(ch.toChar())
                }
            }
        }
    }
}
