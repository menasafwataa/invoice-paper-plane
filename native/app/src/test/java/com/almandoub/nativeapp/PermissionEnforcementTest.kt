package com.almandoub.nativeapp

import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File

/**
 * **كل مفتاح في شاشة الصلاحيات لازم يقفل حاجة حقيقية** (قرار مينا ٢ يناير ٢٠٢٧، عيب ١٨).
 *
 * الشاشة بتعرض `PERMISSION_KEYS` كلها. لو مفتاح معروض ومفيش مكان بيقراه، المالك بيفتكره شغّال
 * وهو مش شغّال — وده اللي حصل مع ٢٠ مفتاح. التست دي بتقرا كود الشاشات (مش بتشغّل أندرويد) وبتتأكد
 * إن كل مفتاح ليه **نداء بوابة** فعلًا، أو إن المفتاح بيتنفّذ عن طريق `DocAction` بنداء مساعد.
 *
 * الملفات المستثناة: `Roles.kt` (تعريف المفاتيح) و`PermissionsActivity.kt` (بتعرضها) —
 * الاتنين بيتكلموا عن المفتاح من غير ما يقفلوا حاجة.
 */
class PermissionEnforcementTest {

    /** المفاتيح اللي بتتنفّذ عن طريق `DocAction` — البوابة اسمها دالة مساعدة، مش نص المفتاح. */
    private val indirect = mapOf(
        "invoice_edit_delete" to listOf("canEditInvoice"),
        "invoice_delete" to listOf("canDeleteInvoice"),
        "voucher_edit_delete" to listOf("canEditVoucher"),
        "voucher_delete" to listOf("canDeleteVoucher"),
        "party_opening_balance" to listOf("canEditOpeningBalance"),
    )

    // **`Roles.kt` مش هنا**: تعريف المفاتيح في الـcore، مش في كود الشاشات. و`StoreInfo.kt`
    // مستثنى من الاستثناء عن قصد — بوابة `other_reps_invoices` بتشتغل جوه `repScope` هناك.
    private val exempt = setOf("PermissionsActivity.kt")

    @Test
    fun everyPermissionKeyHasAnEnforcementPath() {
        val dir = appSourceDir()
        val files = dir.listFiles { f -> f.name.endsWith(".kt") && f.name !in exempt }?.toList()
            ?: fail("مش لاقي كود الشاشات في $dir").let { return }
        val text = files.associate { it.name to it.readText() }

        val missing = ArrayList<String>()
        for (k in PERMISSION_KEYS) {
            val literal = Regex("""(can|blocked|refusalForPermission|permissionRefusal)\(\s*[^)\n]*"${Regex.escape(k.key)}"""")
            val byLiteral = text.values.any { literal.containsMatchIn(it) }
            val helpers = indirect[k.key].orEmpty()
            val byHelper = helpers.any { h -> text.values.any { it.contains("StoreInfo.$h(") } }
            if (!byLiteral && !byHelper) missing.add(k.key)
        }
        assertTrue(
            "مفاتيح معروضة في شاشة الصلاحيات ومش بتقفل أي حاجة: $missing — " +
                "يا تتقفل في مكانها، يا تتشال من الشاشة.",
            missing.isEmpty(),
        )
    }

    /** الملفات المستثناة موجودة فعلًا — لو اتغيّر اسمها التست ما تفقدش معناها بالسكوت. */
    @Test
    fun exemptFilesStillExist() {
        val dir = appSourceDir()
        val names = dir.list()?.toSet() ?: emptySet()
        val gone = exempt.filter { it !in names }
        assertTrue("ملفات الاستثناء مش موجودة: $gone", gone.isEmpty())
    }

    /** كود الشاشات: من مجلد الموديول أو من جذر المستودع، حسب من فين اتشغّلت Gradle. */
    private fun appSourceDir(): File {
        val rel = "app/src/main/java/com/almandoub/nativeapp"
        var dir: File? = File(System.getProperty("user.dir") ?: ".").absoluteFile
        val tried = ArrayList<String>()
        var hops = 0
        while (dir != null && hops < 6) {
            for (cand in listOf(File(dir, rel), File(dir, "src/main/java/com/almandoub/nativeapp"))) {
                tried.add(cand.path)
                if (cand.isDirectory) return cand
            }
            dir = dir.parentFile
            hops++
        }
        fail("مش لاقي كود الشاشات. دوّرت في: $tried")
        error("unreachable")
    }
}
