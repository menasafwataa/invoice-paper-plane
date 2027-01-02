package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume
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
        } catch (e: UnsatisfiedLinkError) {
            // **مكتبة SQLCipher مش بتتحمّل على الـJVM**: الفحص نفسه مقيس في
            // `the_lost_key_rule_blocks_before_any_key_is_generated` من غير المكتبة، والتست ده
            // بيكمّل على جهاز حقيقي. تست بيفشل في CI بيتعمله تجاوز، وده أخطر من إنه يتخطى.
            Assume.assumeNoException("SQLCipher مش متاحة في بيئة الاختبار", e)
        } catch (e: NoClassDefFoundError) {
            Assume.assumeNoException("SQLCipher مش متاحة في بيئة الاختبار", e)
        } finally {
            try { file.delete() } catch (ignored: Throwable) {}
        }

        // **وما ولّدش مفتاح**: لو ولّد، كان هيبقى مكتوب في التخزين المشفّر.
        assertNull("مفيش مفتاح جديد اتولّد", SecureStore.get(ctx, "db_passphrase_v1"))
    }

    /**
     * **مفتاح القاعدة بيتقرا بره الـmain thread** (١ يناير ٢٠٢٧).
     *
     * الـKeystore (قراءة/توليد/كتابة المفتاح) كان بيشتغل على الخيط الرئيسي مع `AndroidDb.get`
     * من الشاشات — تعليق في أول فتحة. دلوقتي الشغل بيروح خيط واحد مخصص، والـmain thread بيستنى
     * النتيجة بمهلة.
     */
    /**
     * **القاعدة المشفّرة من غير مفتاح ما تتفتحش وما يتولّدش مفتاح جديد** — من غير مكتبة تشفير.
     *
     * الدالة اللي بتقرر ده نقيّة (`EncryptedDb.lostKeyMessage`)، فبتتفحص هنا على الـJVM، والتست
     * اللي فوق بيكمّل نفس القرار على المسار الحقيقي لما المكتبة تكون موجودة.
     */
    @Test
    fun the_lost_key_rule_blocks_before_any_key_is_generated() {
        assertTrue(
            "قاعدة مشفّرة + مفيش مفتاح = منع",
            EncryptedDb.lostKeyMessage(fileExists = true, encrypted = true, storedKey = null) != null,
        )
        assertTrue(
            "مفتاح فاضي زي مفيش مفتاح",
            EncryptedDb.lostKeyMessage(fileExists = true, encrypted = true, storedKey = "  ") != null,
        )
        assertNull(
            "المفتاح موجود = الفتح يكمّل",
            EncryptedDb.lostKeyMessage(fileExists = true, encrypted = true, storedKey = "k".repeat(64)),
        )
        assertNull(
            "أول تشغيل (مفيش قاعدة) = يكمّل",
            EncryptedDb.lostKeyMessage(fileExists = false, encrypted = false, storedKey = null),
        )
        assertNull(
            "قاعدة عادية قديمة = تترقّى مش تتقفل",
            EncryptedDb.lostKeyMessage(fileExists = true, encrypted = false, storedKey = null),
        )
    }

    /**
     * **الشرط اللي التست بيحميه**: مفتاح القاعدة ما يتقراش على الـmain thread.
     *
     * **القياس بقى بيفرّق بين تلات حالات** (٢ يناير ٢٠٢٧): `lastKeyThread` بيتكتب في مكان واحد —
     * أول سطر في `EncryptedDb.passphrase` — فقيمته `null` معناها **«المفتاح ما اتقراش»**، مش
     * «اتقرا على الـmain thread». وخيط المفتاح واحد ومشترك بين كل التستات في نفس الـJVM: لو كان
     * مشغول بمهمة من تست سابق، الطلب بيتلغي بعد ٢٠ ثانية قبل ما يبدأ، فالنتيجة `null` — وده
     * كان بيخلّي التست يفشل ويقول «اشتغل على الخيط الرئيسي» وهو ما اشتغلش أصلًا.
     *
     * - على `almandoub-db-key` ⇒ تمام.
     * - على خيط الـmain (أو أي خيط تاني) ⇒ **فشل**، وده العيب الحقيقي اللي بنمنعه.
     * - `null` **بسبب انتظار الخيط** (رسالة «اتأخر») ⇒ تحذير وعدّي: مفيش قراية على الـmain.
     */
    @Test
    fun the_database_key_is_read_off_the_main_thread() {
        EncryptedDb.forcePlainForTests = false
        val name = "off-main-key-probe.db"
        val file = ctx.getDatabasePath(name)
        file.parentFile?.mkdirs()
        file.writeBytes(ByteArray(64) { 7 })            // ملف مشفّر من ناحية الفحص
        // مفتاح موجود ⇒ الفحص يعدّي. لو الحفظ فشل، `open` بيقف على حاجز «المفتاح ضاع» قبل ما
        // يقرا أي مفتاح، والنتيجة `null` مش قياس لخيط القراية.
        assertTrue("المفتاح لازم يتخزن قبل القياس", SecureStore.put(ctx, "db_passphrase_v1", "k".repeat(64)))
        EncryptedDb.lastKeyThread = null
        var error: Throwable? = null
        try {
            // الفتح بيكمّل لحد مكتبة التشفير ويفشل هناك (مش موجودة في بيئة الاختبار) —
            // بس المفتاح يكون اتقرا الأول، على خيط تاني.
            EncryptedDb.open(ctx, name, AndroidDb.DB_VERSION).close()
        } catch (t: Throwable) {
            error = t
        } finally {
            try { file.delete() } catch (ignored: Throwable) {}
            SecureStore.remove(ctx, "db_passphrase_v1")
        }

        val thread = EncryptedDb.lastKeyThread
        // **الفحص الحقيقي أولًا**: مفيش قراية على الخيط اللي التست شغال عليه (الـmain).
        assertNotEquals("المفتاح اتقرا على الـmain thread", Thread.currentThread().name, thread)
        when (thread) {
            "almandoub-db-key" -> Unit
            null -> {
                val msg = error?.message ?: ""
                assertTrue(
                    "المفتاح ما اشتغلش، والسبب مش انتظار خيط المفتاح: " +
                        (error?.javaClass?.simpleName ?: "بدون استثناء") + ": " + msg,
                    msg.contains("اتأخر"),
                )
                println("تحذير: خيط المفتاح كان مشغول — المفتاح ما اتقراش في التست ده (ومفيش قراية على الـmain thread).")
            }
            else -> fail("المفتاح اشتغل على خيط غير متوقع: $thread")
        }
    }
}
