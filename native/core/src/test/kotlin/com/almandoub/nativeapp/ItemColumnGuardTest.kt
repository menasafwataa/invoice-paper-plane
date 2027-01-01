package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * **حارس أعمدة قوايم الأصناف.**
 *
 * القاعدة اللي بيحرسها (قرار الوالد ١ يناير ٢٠٢٧): أي عمود جديد في `SELECT` بيتزاد في **آخره**،
 * والفهرس بيتقرا من **ثابت مسمّى** مش رقم مكتوب بالإيد.
 *
 * السبب إنه موجود: `#577` (قسم الصنف) و`#578` (سعر البيع) بيضيفوا عمود في نفس المكان. اللي يدخل
 * التاني لازم يغيّر ثابت واحد من ٨ لـ٩. لو حد كتب `it[8]` بالإيد، القايمة هتعرض القسم في خانة
 * سعر البيع، ومحدش هيلاحظ غير لما عميل يشتكي.
 *
 * التست بيقرا الكود نفسه (مش بينده عليه) ويقارن **كل ثابت بالعمود اللي في الـSELECT فعلًا**،
 * ويفشل لو رجع رقم مكتوب بالإيد جوه أي `ItemRow(...)`.
 */
class ItemColumnGuardTest {

    private val source: String by lazy {
        val candidates = listOf(
            File("src/main/kotlin/com/almandoub/nativeapp/BackupStore.kt"),
            File("core/src/main/kotlin/com/almandoub/nativeapp/BackupStore.kt"),
            File("native/core/src/main/kotlin/com/almandoub/nativeapp/BackupStore.kt"),
        )
        val file = candidates.firstOrNull { it.exists() }
            ?: throw IllegalStateException("مش لاقي BackupStore.kt من " + File(".").absolutePath)
        file.readText()
    }

    private fun constant(name: String): Int {
        val m = Regex("private const val " + name + " = (\\d+)").find(source)
            ?: throw AssertionError("الثابت $name مش موجود — الأرقام المكتوبة بالإيد رجعت")
        return m.groupValues[1].toInt()
    }

    /** أعمدة `SELECT` مع احترام الأقواس: `COALESCE(qty,0)` عمود واحد مش اتنين. */
    private fun columns(selectBody: String): List<String> {
        val out = ArrayList<String>()
        val sb = StringBuilder()
        var depth = 0
        for (ch in selectBody) {
            when (ch) {
                '(' -> { depth++; sb.append(ch) }
                ')' -> { depth--; sb.append(ch) }
                ',' -> if (depth == 0) { out.add(sb.toString().trim()); sb.setLength(0) } else sb.append(ch)
                else -> sb.append(ch)
            }
        }
        if (sb.isNotBlank()) out.add(sb.toString().trim())
        return out
    }

    /**
     * أعمدة أول `SELECT` بيبدأ بالبادئة دي.
     *
     * **مش بحث بالكلمة المفتاحية**: `alt_code` بتظهر في استعلامات تانية (بحث الباركود)، فالبحث
     * بكلمة كان بيلقط الاستعلام الغلط. البادئة كاملة بتحدد الاستعلام الواحد المقصود.
     */
    private fun selectStarting(prefix: String): List<String> {
        val m = Regex("SELECT (" + Regex.escape(prefix) + "[^\"\\n]*?) FROM products").find(source)
            ?: throw AssertionError("مش لاقي SELECT بيبدأ بـ«$prefix»")
        return columns(m.groupValues[1])
    }

    @Test
    fun `قايمة المخزون - الثوابت بتشاور على الأعمدة الصح`() {
        val cols = selectStarting("id, name, code, unit, qty_on_hand")
        assertEquals("id", cols[constant("ITEM_COL_ID")])
        assertEquals("name", cols[constant("ITEM_COL_NAME")])
        assertEquals("code", cols[constant("ITEM_COL_CODE")])
        assertEquals("unit", cols[constant("ITEM_COL_UNIT")])
        assertEquals("qty_on_hand", cols[constant("ITEM_COL_ON_HAND")])
        assertEquals("qty", cols[constant("ITEM_COL_STORED")])
        assertEquals("min_qty", cols[constant("ITEM_COL_MIN_QTY")])
        assertEquals("COALESCE(stopped_at,'')", cols[constant("ITEM_COL_STOPPED")])
        assertEquals("COALESCE(category,'')", cols[constant("ITEM_COL_CATEGORY")])
        assertEquals("عمود مكرر في قايمة المخزون", cols.size, cols.distinct().size)
    }

    @Test
    fun `منتقي الصنف - الثوابت بتشاور على الأعمدة الصح`() {
        val cols = selectStarting("id, name, code, alt_code, unit")
        assertEquals("id", cols[constant("PICK_COL_ID")])
        assertEquals("name", cols[constant("PICK_COL_NAME")])
        assertEquals("code", cols[constant("PICK_COL_CODE")])
        assertEquals("alt_code", cols[constant("PICK_COL_ALT_CODE")])
        assertEquals("unit", cols[constant("PICK_COL_UNIT")])
        assertEquals("qty_on_hand", cols[constant("PICK_COL_ON_HAND")])
        assertEquals("qty", cols[constant("PICK_COL_STORED")])
        assertEquals("min_qty", cols[constant("PICK_COL_MIN_QTY")])
        assertEquals("COALESCE(category,'')", cols[constant("PICK_COL_CATEGORY")])
        assertEquals("عمود مكرر في منتقي الصنف", cols.size, cols.distinct().size)
    }

    @Test
    fun `كارت الصنف - stopped_at و category في الآخر بالأرقام الصح`() {
        val m = Regex("SELECT (id, name, unit, qty[\\s\\S]*?) FROM products WHERE id = \\?").find(source)
            ?: throw AssertionError("مش لاقي SELECT كارت الصنف")
        val cols = columns(m.groupValues[1].replace("\n", " "))
        assertEquals("COALESCE(stopped_at,'')", cols[constant("DETAIL_STOPPED_AT")])
        assertEquals("COALESCE(category,'')", cols[constant("DETAIL_CATEGORY")])
        assertEquals("عمود مكرر في كارت الصنف", cols.size, cols.distinct().size)
    }

    @Test
    fun `مفيش رقم مكتوب بالإيد جوه أي ItemRow`() {
        val blocks = Regex("ItemRow\\(([\\s\\S]*?)\\n\\s*\\)").findAll(source).map { it.groupValues[1] }.toList()
        assertTrue("مفيش ItemRow خالص — التست مش بيتحقق من حاجة", blocks.isNotEmpty())
        for (b in blocks) {
            val magic = Regex("\\bit\\[\\d+\\]").find(b)
            assertTrue(
                "فيه رقم مكتوب بالإيد جوه ItemRow: " + (magic?.value ?: "") + " — استخدم الثابت المسمّى",
                magic == null,
            )
        }
    }

    @Test
    fun `كارت الصنف بيقرا stopped_at و category من الثوابت`() {
        val block = Regex("stoppedAt = \\(head\\[(\\w+)\\]").find(source)?.groupValues?.get(1)
            ?: throw AssertionError("stoppedAt مش مقروء من ثابت")
        assertEquals("DETAIL_STOPPED_AT", block)
        val cat = Regex("category = \\(head\\[(\\w+)\\]").find(source)?.groupValues?.get(1)
            ?: throw AssertionError("category مش مقروء من ثابت")
        assertEquals("DETAIL_CATEGORY", cat)
    }
}
