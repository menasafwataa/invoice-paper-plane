package com.almandoub.nativeapp

import android.content.Context
import android.os.Looper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * **توليد كود العضو بره خيط الواجهة** (١ يناير ٢٠٢٧).
 *
 * `setMemberCode` بيعمل هشّة PBKDF2 (١٢٠ ألف تكرار) لكل عضو عشان يتأكد إن الكود مش مستخدم —
 * وكان بينادى من `TeamActivity` على خيط الواجهة، فتوليد كود لعشرة أعضاء بيجمّد الشاشة.
 *
 * التست بيقيس الخيط اللي الشغل مشي عليه فعلًا، مش بس إن النتيجة رجعت.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class MemberCodeThreadTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun the_member_code_is_generated_and_saved_off_the_main_thread() {
        AndroidDb.reset(ctx)
        val store = AndroidDb.get(ctx)
        // `saveMember` داخلي في الـcore — من الـapp بنضيف العضو بالطريق الرسمي.
        val (newId, addError) = store.addMember(Role.OWNER, "عضو تجريبي", "01000000009")
        assertNull("إضافة العضو فشلت: $addError", addError)
        val memberId = newId!!

        // التست بيبدأ من الـmain — ده اللي بيخلي المقارنة مع الخيط التاني معنى.
        assertSame("التست لازم يبدأ من خيط الواجهة", Looper.getMainLooper(), Looper.myLooper())

        MemberCodeJob.lastThread = null
        val done = CountDownLatch(1)
        var code: String? = null
        var error: String? = null
        MemberCodeJob.issue(store, Role.OWNER, memberId) { c, e ->
            code = c
            error = e
            done.countDown()
        }

        // الشغل بيخلص في أجزاء من الثانية؛ بنلف على الـmain looper لحد ما الرد يوصل.
        val deadline = System.currentTimeMillis() + 20_000
        while (!done.await(50, TimeUnit.MILLISECONDS)) {
            shadowOf(Looper.getMainLooper()).idle()
            if (System.currentTimeMillis() > deadline) break
        }

        assertEquals(
            "التوليد والحفظ مشوا على خيط الواجهة",
            MemberCodeJob.THREAD_NAME,
            MemberCodeJob.lastThread,
        )
        assertNull("الحفظ رجّع خطأ: $error", error)
        assertNotNull("مفيش كود رجع", code)
        assertEquals(
            "الكود اللي اتقال مش هو اللي اتحفظ",
            memberId,
            store.memberByCode(code!!)?.id,
        )
    }
}
