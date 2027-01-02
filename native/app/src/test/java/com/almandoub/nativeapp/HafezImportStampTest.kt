package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.io.FileOutputStream
import java.util.zip.GZIPOutputStream

/**
 * **ختم الاستيراد لازم يطلع من مقارنة فعلية** (ob-111h).
 *
 * كان: `Hafez.convert` بيكتب ٦ جداول **من غير `_meta`**، و`writeImportCheck` بيدور على
 * `_meta.rows_per_table`، فما يلاقيهوش ⇒ الحلقة كلها بتتخطى والختم بيطلع «✓ مطابق للملف»
 * **من غير ما يقارن حاجة**. دلوقتي الملف بيقول عدّاداته ومجموع فلوسه، والقاعدة بتتقارن بيها.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class HafezImportStampTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()
    private val file = RealData.require("/workspace/hf/hf.db")

    @Test
    fun the_stamp_is_a_real_comparison_not_a_courtesy() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val tmp = File.createTempFile("hafez-stamp", ".json.gz")
        val plan = Hafez.convert(HafezSqlite.open(file.absolutePath), tmp)
        s.importHafez(HafezSqlite.open(file.absolutePath), tmp)
        val stamp = s.importCheckLine() ?: ""
        println("== ختم الاستيراد: $stamp")
        println("== عدّادات الملف: فواتير ${plan.invoices} · بنود ${plan.items} · سندات ${plan.payments}")
        assertTrue("الختم لازم يقول إنه طابق فعلًا: $stamp", stamp.startsWith("✓"))
        assertFalse("ومفيش تحذير ناقص: $stamp", stamp.contains("⚠"))
        // **العدّاد اللي الملف بيقوله هو اللي القاعدة اتقارنت بيه** — مش رقم مخترع.
        assertTrue("عدد الفواتير في المقارنة", s.countInvoices() == plan.invoices)
    }

    @Test
    fun a_file_without_numbers_is_not_called_a_match() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val bare = File.createTempFile("bare", ".json.gz")
        GZIPOutputStream(FileOutputStream(bare)).bufferedWriter(Charsets.UTF_8).use { w ->
            w.write("{\"invoices\":[],\"invoice_items\":[],\"payments\":[],\"customers\":[],\"suppliers\":[],\"products\":[]}")
        }
        s.importBackup(bare.inputStream())
        val stamp = s.importCheckLine() ?: ""
        println("== ختم ملف بلا بيان: $stamp")
        assertTrue("ملف بلا بيان ما يتقالش عليه مطابق: $stamp", stamp.contains("مش متحقق"))
    }
}
