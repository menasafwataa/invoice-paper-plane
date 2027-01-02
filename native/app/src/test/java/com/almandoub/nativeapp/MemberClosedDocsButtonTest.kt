package com.almandoub.nativeapp

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **زرار «خد نسخة من شغلك» على شاشة القفل** (٢ يناير ٢٠٢٧): بيظهر للعضو، **وما بيظهرش لصاحب الحساب**.
 *
 * الزرار بيطلّع مستندات العضو هو بس (الفلاتر نفسها متختبرة في `MemberDocsExportTest` في `:core`)،
 * واللي بيتقاس هنا حاجة واحدة: **مين بيشوفه**. صاحب الحساب عنده النسخة الكاملة من شاشة النسخ
 * الاحتياطي، فزرار نسخة ناقصة على شاشته غلط.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class MemberClosedDocsButtonTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun texts(v: View): List<String> {
        val out = ArrayList<String>()
        if (v is TextView) out.add(v.text?.toString() ?: "")
        if (v is ViewGroup) for (i in 0 until v.childCount) out.addAll(texts(v.getChildAt(i)))
        return out
    }

    private fun closedScreen(): MemberClosedActivity =
        Robolectric.buildActivity(MemberClosedActivity::class.java).create().get()

    private fun hasCopyButton(a: MemberClosedActivity): Boolean =
        texts(a.window.decorView).any { it.contains("خد نسخة من شغلك") }

    @Test
    fun a_linked_member_sees_the_copy_button() {
        val db = AndroidDb.get(ctx)
        val (id, error) = db.addMember(Role.OWNER, "مندوب", "01000000071", Role.REP.key)
        assertNull(error)
        // الربط بينزّل الدور: محتاج رقم صاحب الحساب (عيب ٤٥) — الجهاز لسه مالك.
        StoreInfo.setRolePin(ctx, "123456")
        assertNull(StoreInfo.adoptMember(ctx, id!!, Role.REP.key, ownerPin = "123456"))
        assertTrue("العضو بيشوف زرار النسخة", hasCopyButton(closedScreen()))
    }

    @Test
    fun the_owner_does_not_see_it() {
        // جهاز صاحب الحساب: مفيش عضو مربوط — النسخة الكاملة عنده في شاشة النسخ الاحتياطي.
        StoreInfo.clearDeviceMemberId(ctx)
        StoreInfo.invalidateRole()
        assertFalse("صاحب الحساب ما بيشوفش الزرار", hasCopyButton(closedScreen()))
    }
}
