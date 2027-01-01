package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.io.FileInputStream

/**
 * **الاستيراد الآمن على ملف مينا الحقيقي**: بيقرا في قاعدة مرحلة، والحيّة ما بتتلمسش،
 * وبيتبدّل مرة واحدة لما يخلص. ولو الملف باظ في النص، القديم بيفضل زي ما هو بالحرف.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ImportStagedTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()
    private val real = RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")

    @Test
    fun the_real_backup_imports_and_replaces_the_database_in_one_swap() {
        AndroidDb.reset(ctx)
        var lastInvoices = 0
        var progressCalls = 0
        val stats = FileInputStream(real).use { input ->
            AndroidDb.importStaged(ctx, input, onProgress = { p ->
                progressCalls++
                lastInvoices = p.invoices
            })
        }
        // نفس أرقام الملف
        assertEquals(10832, stats.invoices)
        assertEquals(54287, stats.items)
        assertEquals(3924, stats.payments)
        // الشاشة كانت بتاخد تقدّم فعلي (أكتر من نداء واحد)
        assertTrue("لازم يبقى فيه تقدّم أثناء القراءة", progressCalls > 10)
        assertEquals(10832, lastInvoices)

        // والقاعدة الحيّة بقت هي الجديدة
        val s = AndroidDb.get(ctx)
        assertEquals(10832, s.countInvoices())
        assertEquals(205, s.countParties("customer"))
        assertEquals(10, s.countParties("supplier"))
        assertEquals(391, s.countItems())
        assertTrue(s.importCheckLine()!!.contains("مطابق"))
    }

    /** ملف بايظ في النص: استثناء، والقاعدة القديمة ما اتغيّرتش ولا سطر. */
    @Test
    fun a_broken_file_leaves_the_old_data_untouched() {
        AndroidDb.reset(ctx)
        val s0 = AndroidDb.get(ctx)
        val id = s0.saveParty(BackupStore.PartyDraft(kind = "customer", name = "قبل الاستيراد", phone = null, openingBalance = 0.0))
        assertEquals(1, s0.countParties("customer"))

        // أول ٦٠ كيلو من الملف الحقيقي: gzip مقطوع ⇒ فشل في النص
        val broken = File(ctx.cacheDir, "broken.json.gz")
        val head = ByteArray(60000)
        FileInputStream(real).use { it.read(head) }
        broken.writeBytes(head)

        try {
            FileInputStream(broken).use { AndroidDb.importStaged(ctx, it) }
            fail("الملف المقطوع لازم يفشل")
        } catch (e: Throwable) {
            // متوقع
        }

        // القاعدة القديمة زي ما هي بالحرف
        val after = AndroidDb.get(ctx)
        assertEquals(1, after.countParties("customer"))
        assertEquals(0, after.countInvoices())
        assertTrue(after.partiesPage(0, 10, "customer", "قبل الاستيراد").any { it.id == id })
    }

    /** الإلغاء في النص: بيرجع بقاعدة قديمة سليمة، ومفيش حالة نص-نص. */
    @Test
    fun cancelling_midway_keeps_the_old_database() {
        AndroidDb.reset(ctx)
        val s0 = AndroidDb.get(ctx)
        s0.saveParty(BackupStore.PartyDraft(kind = "customer", name = "قديم", phone = null, openingBalance = 0.0))
        var calls = 0
        try {
            FileInputStream(real).use { input ->
                AndroidDb.importStaged(ctx, input, shouldCancel = { calls++ > 20 })
            }
            fail("الإلغاء لازم يوقف الاستيراد")
        } catch (e: BackupStore.ImportCancelled) {
            // متوقع
        }
        val after = AndroidDb.get(ctx)
        assertEquals(0, after.countInvoices())
        assertEquals(1, after.countParties("customer"))
    }
}
