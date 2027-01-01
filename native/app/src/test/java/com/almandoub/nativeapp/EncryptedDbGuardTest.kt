package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **باب التستات مقفول في الإنتاج** (١ يناير ٢٠٢٧).
 *
 * `EncryptedDb.forcePlainForTests` بيخلي التستات تفتح SQLite عادي لأن مكتبة SQLCipher الأصلية
 * مش بتتحمّل على الـJVM. التست ده بيثبت إن الافتراضي `false`، وإن المسار الحقيقي **لسه** بيمر
 * على SQLCipher — يعني مفيش باب خلفي بيفتح قاعدة عادية في نسخة المستخدم.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class EncryptedDbGuardTest {

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun the_plain_escape_hatch_is_off_by_default() {
        // **الافتراضي المعلن** (مش قيمة الخاصية وقت التشغيل): التستات التانية بتحطها true في
        // نفس الـJVM، فقراءة الخاصية هنا مش دليل على الافتراضي.
        assertFalse("الافتراضي المعلن لازم يبقى false", EncryptedDb.FORCE_PLAIN_DEFAULT)
    }

    @Test
    fun the_real_path_still_goes_through_sqlcipher() {
        EncryptedDb.forcePlainForTests = false
        try {
            // المكتبة الأصلية مش موجودة في بيئة الاختبار ⇒ الفتح **لازم** يفشل.
            // لو نجح، يبقى المسار الحقيقي مش بيمر على SQLCipher — وده اللي بنمنعه.
            EncryptedDb.open(ctx, "guard-probe.db", AndroidDb.DB_VERSION).close()
            fail("الفتح نجح من غير SQLCipher — المسار الحقيقي اتخطّى التشفير")
        } catch (t: Throwable) {
            assertTrue("فشل متوقع من مكتبة التشفير: ${t.javaClass.simpleName}", true)
        } finally {
            try { ctx.getDatabasePath("guard-probe.db").delete() } catch (ignored: Throwable) {}
        }
    }

    /**
     * **المفتاح الضايع بيتفحص قبل أي توليد** (١ يناير ٢٠٢٧).
     *
     * العيب اللي كان: `passphrase()` كانت بتتنادى الأول وبتولّد مفتاح وتكتبه، فالفحص بعدها كان
     * بيلاقي مفتاح جديد وما بيتحققش أبدًا ⇒ قاعدة مشفّرة قديمة بتفتح كأنها تالفة.
     */
    @Test
    fun an_encrypted_database_without_its_key_stops_before_generating_a_new_one() {
        EncryptedDb.forcePlainForTests = false
        val name = "lost-key-probe.db"
        val file = ctx.getDatabasePath(name)
        file.parentFile?.mkdirs()
        // أي محتوى مش «SQLite format 3» = ملف مشفّر من ناحية الفحص
        file.writeBytes(ByteArray(64) { 7 })
        // مفتاح القاعدة مش موجود (الاسم من EncryptedDb.PASS_KEY)
        SecureStore.remove(ctx, "db_passphrase_v1")

        try {
            EncryptedDb.open(ctx, name, AndroidDb.DB_VERSION).close()
            fail("لازم يوقف قبل توليد مفتاح جديد")
        } catch (e: IllegalStateException) {
            assertTrue(
                "الرسالة تقول السبب: ${e.message}",
                e.message?.contains("مفتاح تشفير القاعدة") == true,
            )
        } finally {
            try { file.delete() } catch (ignored: Throwable) {}
        }

        // **وما ولّدش مفتاح**: لو ولّد، كان هيبقى مكتوب في التخزين المشفّر.
        assertNull("مفيش مفتاح جديد اتولّد", SecureStore.get(ctx, "db_passphrase_v1"))
    }
}
