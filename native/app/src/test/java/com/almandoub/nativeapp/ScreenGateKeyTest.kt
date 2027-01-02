package com.almandoub.nativeapp

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * **حرس البوابة الميتة** (٢ يناير ٢٠٢٧) — التست دي بتمسك العيب من غير ما حد يدوّر عليه في كل بيلد.
 *
 * العيب: شاشة تتحمي بمفتاح المندوب **عنده** أصلًا، فالبوابة ما بتقفلش حاجة. حصلت مرتين:
 * `ShoppingListActivity` و`LabelActivity`، وبعدها `ExpiryReportActivity`، وبعدها `ExcelExportActivity`.
 * والدوّار اليدوي مش حرس.
 *
 * القاعدة: **أي `StoreInfo.blocked(this, "key")` في شاشة لازم يمنع المندوب فعلًا** — يعني
 * `allowedFor` بمفتاح وظيفة `rep` وصفوف فاضية ترجّع `false`. اللي مش كده يا إما مفتاحه غلط،
 * يا إما الشاشة دي **أداة من أدوات المندوب** وبتتكتب في `ALLOWED` بسبة مكتوبة.
 *
 * المنطق مش مكرر هنا: بيتسأل نفس الدالة اللي الشاشة بتسألها (`allowedFor`)، فالاختبار ما يعدّيش
 * لو القاعدة نفسها اتغيّرت.
 */
class ScreenGateKeyTest {

    /** أدوات المندوب: البوابة عليها مقصودة إنها تفتح له، وبتقفل غير المندوب. */
    private val ALLOWED: Map<String, String> = mapOf(
        "MessagesActivity.kt" to "رسايل واتساب والتذكير أداة المندوب في الشارع (قرار مينا ١ يناير)",
        "VisitsActivity.kt" to "الزيارات أداة المندوب (قرار مينا ١ يناير)",
        "VouchersActivity.kt" to "التحصيلات أداة المندوب — بيحصّل من العملاء (قرار مينا ١ يناير)",
        "InventoryActivity.kt" to "المخزون: المندوب لازم يشوف المتاح قبل ما يبيع",
    )

    private val rep = Person(userId = "member-rep", name = "rep", role = Role.REP, roleKey = Role.REP.key)

    /** المفتاح ده مفتوح للمندوب فعلًا على صفوف فاضية (يعني من الافتراضي)؟ */
    private fun repPasses(key: String): Boolean = allowedFor(PermissionRows(), rep, key)

    private fun sourcesDir(): File {
        val rel = "src/main/java/com/almandoub/nativeapp"
        var d: File? = File("").absoluteFile
        while (d != null) {
            for (cand in listOf(File(d, rel), File(d, "app/$rel"))) if (cand.isDirectory) return cand
            d = d.parentFile
        }
        throw AssertionError("مش لاقي مجلد الشاشات (src/main/java/com/almandoub/nativeapp) من " + File("").absolutePath)
    }

    private fun gates(): Map<String, List<String>> {
        val re = Regex("""StoreInfo\.blocked\(\s*(?:this|ctx|context)\s*,\s*"([a-z_]+)"""")
        val out = LinkedHashMap<String, MutableList<String>>()
        for (f in sourcesDir().listFiles().orEmpty().sortedBy { it.name }) {
            if (!f.name.endsWith(".kt")) continue
            val text = f.readText()
            for (m in re.findAll(text)) out.getOrPut(f.name) { mutableListOf() }.add(m.groupValues[1])
        }
        return out
    }

    @Test
    fun every_screen_gate_actually_blocks_a_rep() {
        val dead = ArrayList<String>()
        for ((file, keys) in gates()) {
            if (ALLOWED.containsKey(file)) continue
            for (k in keys) if (repPasses(k)) dead.add("$file → $k")
        }
        assertTrue(
            "بوابات ميتة: المفتاح مفتوح للمندوب فالشاشة ما بتتقفلش. يا تتغيّر لمفتاح المندوب ما عندوش، " +
                "يا الشاشة تتكتب في ALLOWED بسبة. الميت: " + dead.joinToString(" · "),
            dead.isEmpty(),
        )
    }

    /** السبب المكتوب مش زينة: كل اسم في `ALLOWED` لازم يكون شاشة فيها بوابة فعلًا. */
    @Test
    fun the_allowed_list_has_no_stale_names() {
        val g = gates()
        val missing = ALLOWED.keys.filter { !g.containsKey(it) }
        assertTrue("أسماء في ALLOWED مش شاشات ببوابة: $missing", missing.isEmpty())
        for ((file, reason) in ALLOWED) assertTrue("سبب مكتوب لـ$file", reason.isNotBlank())
        // والشاشات المسموحة فعلًا لازم تكون بتفتح للمندوب — وإلا الاسم ساكت على عيب تاني.
        for (file in ALLOWED.keys) assertTrue("$file مكتوب في ALLOWED بس مفيش مفتاح بيفتح للمندوب", g[file]!!.any { repPasses(it) })
    }

    /**
     * **عيب ٤٠**: بلاطة «عرض سعر» كانت بتتضاف من غير بوابة، والشاشة اللي بتفتحها بلا بوابة —
     * فالكاشير وأمين المخزن بيعملوا مستند ما يقدروش يفتحوه بعد كده.
     */
    @Test
    fun the_quote_tile_and_its_screen_are_behind_price_lists() {
        val main = java.io.File(sourcesDir(), "MainActivity.kt").readText()
        val at = main.indexOf("actionTile(\"عرض سعر\"")
        assertTrue("بلاطة عرض سعر مش موجودة", at > 0)
        val before = main.substring(maxOf(0, at - 500), at)
        assertTrue("بلاطة عرض السعر بلا بوابة price_lists", before.contains("can(this, \"price_lists\")"))

        val screen = java.io.File(sourcesDir(), "NewDocumentActivity.kt").readText()
        assertTrue("شاشة المستند بلا بوابة", screen.contains("StoreInfo.blocked(this, gateKey"))
        assertTrue("عرض السعر مش على price_lists", screen.contains("\"price_lists\""))
        assertTrue("الطلبية مش على orders", screen.contains("\"orders\""))
    }

    /** الشاشات اللي القرار إنها تتقفل على المندوب — عيّنة ثابتة، لو رجعت مفتوحة التست بتحمر. */
    @Test
    fun the_screens_we_closed_stay_closed() {
        // التصدير: `backup` أو وظيفة محاسب/مراجع — فبوابته على مفتاحين، والمندوب مقفول عليهم الاتنين.
        val mustClose = mapOf(
            "ExcelExportActivity.kt" to listOf("backup", "books"),
            "ImportActivity.kt" to listOf("backup"),
            "TemplateActivity.kt" to listOf("settings"),
            "SecurityActivity.kt" to listOf("settings"),
            "DiagnosticsActivity.kt" to listOf("audit"),
            "ActivityLogActivity.kt" to listOf("audit"),
            "ShoppingListActivity.kt" to listOf("purchase_invoices"),
            "LabelActivity.kt" to listOf("stock_adjust"),
            "PriceListsActivity.kt" to listOf("price_lists"),
            "PermissionsActivity.kt" to listOf("users"),
        )
        val g = gates()
        for ((file, keys) in mustClose) {
            for (k in keys) assertFalse("$file بقت مفتوحة للمندوب على $k", repPasses(k))
            val scanned = g[file].orEmpty().distinct()
            assertTrue("$file فيها بوابة على مفتاح مش في القايمة: $scanned", keys.containsAll(scanned))
        }
    }
}
