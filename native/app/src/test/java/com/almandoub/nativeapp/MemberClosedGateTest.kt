package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * **قفل الجهاز لما العضوية تتقفل** (٢ يناير ٢٠٢٧): العضو اللي اتشال أو اتقفل ما بيفتحش أي شاشة.
 *
 * **الشاشة المستخدمة في التست `MessagesActivity` عن قصد**: المندوب **مسموح له** بيها
 * (`messages` عند المالك والمدير والمشرف والمندوب، فقاعدة «الأدنى ما ياخدش أكتر من الأعلى» ما
 * بتقفلهاش). كده اللي بيتقاس هو **قفل العضوية مش قفل الصلاحية** — لو استخدمنا شاشة مقفولة على
 * المندوب، التست هيبقى أخضر والباب مفتوح.
 *
 * وكل تست بيتأكد إن **الشاشة اللي بتفتح هي `MemberClosedActivity` بالتحديد**، مش أي شاشة بتقفل —
 * عشان لو البوابة اتشالت من `ChildActivity` بكرة التست يحمر فورًا.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class MemberClosedGateTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun linkedRep(db: BackupStore): String {
        val (id, e) = db.addMember(Role.OWNER, "مندوب", "01000000061", Role.REP.key)
        assertNull(e)
        // الربط بينزّل الدور: محتاج رقم صاحب الحساب (عيب ٤٥) — الجهاز لسه مالك.
        StoreInfo.setRolePin(ctx, "123456")
        assertNull(StoreInfo.adoptMember(ctx, id!!, Role.REP.key, ownerPin = "123456"))
        return id
    }

    /** الشاشة اتقفلت وفتحت شاشة العضوية بالتحديد؟ */
    private fun closedByMembership(controller: org.robolectric.android.controller.ActivityController<MessagesActivity>) {
        assertTrue("الشاشة لازم تقفل نفسها", controller.get().isFinishing)
        assertEquals(
            "القفل من العضوية: شاشة العضوية هي اللي بتفتح",
            MemberClosedActivity::class.java.name,
            shadowOf(controller.get()).nextStartedActivity?.component?.className,
        )
    }

    @Test
    fun a_removed_member_cannot_open_a_child_screen() {
        val db = AndroidDb.get(ctx)
        val id = linkedRep(db)
        assertEquals(MemberState.ACTIVE, StoreInfo.memberState(ctx))
        assertNull(db.removeMember(Role.OWNER, id, isSelf = false))
        assertEquals("العضو اتشال", MemberState.REMOVED, StoreInfo.memberState(ctx))
        closedByMembership(Robolectric.buildActivity(MessagesActivity::class.java).create())
    }

    @Test
    fun a_locked_member_cannot_open_a_child_screen() {
        val db = AndroidDb.get(ctx)
        val id = linkedRep(db)
        assertNull(db.setMemberLocked(Role.OWNER, id, true))
        assertEquals(MemberState.LOCKED, StoreInfo.memberState(ctx))
        closedByMembership(Robolectric.buildActivity(MessagesActivity::class.java).create())
    }

    @Test
    fun an_active_member_opens_the_same_screen_normally() {
        val db = AndroidDb.get(ctx)
        linkedRep(db)
        assertEquals(MemberState.ACTIVE, StoreInfo.memberState(ctx))
        val controller = Robolectric.buildActivity(MessagesActivity::class.java).create()
        assertFalse("العضو الفعّال بيفتح الشاشة دي عادي", controller.get().isFinishing)
        assertNull("ومفيش شاشة عضوية بتفتح", shadowOf(controller.get()).nextStartedActivity)
    }

    @Test
    fun the_gate_itself_closes_any_activity() {
        val db = AndroidDb.get(ctx)
        val id = linkedRep(db)
        assertNull(db.setMemberLocked(Role.OWNER, id, true))
        val plain = Robolectric.buildActivity(Activity::class.java).create()
        assertTrue("البوابة بترجّع true", MemberGate.closed(plain.get()))
        assertTrue("وبتقفل الشاشة", plain.get().isFinishing)
        assertEquals(
            "وبتفتح شاشة العضوية",
            MemberClosedActivity::class.java.name,
            shadowOf(plain.get()).nextStartedActivity?.component?.className,
        )
    }

    @Test
    fun a_screen_already_open_closes_when_the_member_gets_removed() {
        // **عيب ٤٣**: البوابة كانت في `onCreate` بس — جهاز مفتوح بيفضل يبيع ويطبع بعد ما العضو
        // يتشال. دلوقتي النداء في `onResume` كمان.
        val db = AndroidDb.get(ctx)
        val id = linkedRep(db)
        val controller = Robolectric.buildActivity(MessagesActivity::class.java).create().start().resume()
        assertFalse("الشاشة مفتوحة والعضو فعّال", controller.get().isFinishing)
        assertNull(db.removeMember(Role.OWNER, id, isSelf = false))
        controller.pause().resume()
        assertTrue("لازم تقفل أول ما ترجع للمقدمة", controller.get().isFinishing)
        assertEquals(
            "والقفل من العضوية",
            MemberClosedActivity::class.java.name,
            shadowOf(controller.get()).nextStartedActivity?.component?.className,
        )
    }

    @Test
    fun the_closed_screen_has_two_exits_and_no_export() {
        // **عيب ٤٤**: الزرار الأول كان «خد نسخة من بياناتك» وبيطلّع قاعدة الشركة كلها لعضو اتشال.
        // الشاشة بقت رسالة + مخرجين بإثبات: «عندي كود» و«افصل الجهاز عن العضو».
        val controller = Robolectric.buildActivity(MemberClosedActivity::class.java).create()
        val buttons = ArrayList<String>()
        collectButtons(controller.get().findViewById(android.R.id.content), buttons)
        assertEquals("زرارين بس: $buttons", 2, buttons.size)
        assertTrue("فيه «عندي كود»: $buttons", buttons.any { it.contains("كود") })
        assertTrue("وفيه «افصل»: $buttons", buttons.any { it.contains("افصل") })
        assertTrue("ومفيش أي تصدير: $buttons", buttons.none { it.contains("نسخة") })
    }

    @Test
    fun an_active_members_code_unlocks_the_closed_screen() {
        // **المخرج العادي** (٢ يناير ٢٠٢٧): العضو اتشال من نسخة قديمة أو صاحب الحساب داله كود
        // جديد — الكود النشط بيفكّ الجهاز من غير أي تصدير ولا رقم مالك.
        val db = AndroidDb.get(ctx)
        val first = linkedRep(db)
        assertNull(db.removeMember(Role.OWNER, first, isSelf = false))
        assertEquals("الجهاز مقفول", MemberState.REMOVED, StoreInfo.memberState(ctx))
        // صاحب الحساب عمل عضو جديد بكود
        val (second, e) = db.addMember(Role.OWNER, "مندوب جديد", "01000000081", Role.REP.key)
        assertNull(e)
        assertNull(db.setMemberCode(Role.OWNER, second!!, "246810", null))
        val member = db.memberByCode("246810")
        assertEquals("الكود بيلاقي العضو", second, member?.id)
        assertNull("والربط بيمشي", StoreInfo.adoptMember(ctx, member!!.id, member.roleKey))
        assertEquals("الجهاز اتفك", MemberState.ACTIVE, StoreInfo.memberState(ctx))
        val controller = Robolectric.buildActivity(MessagesActivity::class.java).create()
        assertFalse("والشاشات بترجع تفتح", controller.get().isFinishing)
    }

    @Test
    fun a_locked_members_code_does_not_unlock() {
        val db = AndroidDb.get(ctx)
        val first = linkedRep(db)
        assertNull(db.removeMember(Role.OWNER, first, isSelf = false))
        val (second, e) = db.addMember(Role.OWNER, "مندوب مقفول", "01000000082", Role.REP.key)
        assertNull(e)
        assertNull(db.setMemberCode(Role.OWNER, second!!, "135790", null))
        assertNull(db.setMemberLocked(Role.OWNER, second, true))
        assertNull("كود العضو المقفول ما بيفتحش", db.memberByCode("135790"))
        assertEquals("والجهاز لسه مقفول", MemberState.REMOVED, StoreInfo.memberState(ctx))
    }

    private fun collectButtons(view: android.view.View, out: MutableList<String>) {
        if (view is android.widget.Button) out.add(view.text.toString())
        if (view is android.view.ViewGroup) {
            for (i in 0 until view.childCount) collectButtons(view.getChildAt(i), out)
        }
    }

    @Test
    fun restoring_a_backup_without_the_member_keeps_the_device_closed_not_promoted() {
        // **عيب ٤٢ + تصعيد الملكية** (٢ يناير ٢٠٢٧): مندوب فعّال عنده نسخة قديمة من الشركة يعمل
        // استعادة ومش موجود فيها. لو الاستعادة فصلت الجهاز، الجهاز غير المربوط في البرنامج ده =
        // **جهاز المالك** — يعني مندوب يترقّى مالك بأرشيف قديم. فالجهاز بيفضل مربوط وحالته
        // `REMOVED` ⇒ الشاشة بتقفل، والمخرج كود من صاحب الحساب.
        val db = AndroidDb.get(ctx)
        val id = linkedRep(db)
        // **قبل الاستعادة**: مندوب فعّال بيفتح شاشته عادي
        val before = Robolectric.buildActivity(MessagesActivity::class.java).create()
        assertFalse(before.get().isFinishing)
        // الاستعادة استبدلت `members` بعضو مش موجود
        assertNull(db.removeMember(Role.OWNER, id, isSelf = false))
        assertEquals("لسه مربوط بالعضو", id, StoreInfo.deviceMemberId(ctx))
        assertEquals("والحالة متشال", MemberState.REMOVED, StoreInfo.memberState(ctx))
        assertFalse("وده مش جهاز مالك", StoreInfo.roleOf(ctx) == Role.OWNER)
        // **بعد الاستعادة**: مقفول، مش مالك
        closedByMembership(Robolectric.buildActivity(MessagesActivity::class.java).create())
    }

    @Test
    fun the_owners_phone_does_not_become_a_rep_by_typing_a_members_code() {
        // **عيب ٤٥**: زرار «عندي كود دخول» على الرئيسية لكل حد، والربط كان بيكتب الدور بلا حارس.
        // المالك يجرّب كود مندوب ⇒ تليفونه مندوب من غير رقم سري ⇒ الفواتير تختفي ومفيش رجوع.
        //
        // **الملاحظة هنا بالسلوك مش بالدور**: في Robolectric الـKeystore مش موجود فقراءة الدور
        // بترجع الافتراضي، فبنقيس اللي بيتشاف فعلًا: هل الجهاز اتربط؟ وهل الفلتر اتقفل؟
        // **كاش الدور ساكن في `StoreInfo` وبيتنقل بين تستات نفس الجلسة**: تست تانية ربطت الجهاز
        // بمندوب وسابت الكاش على «مندوب»، فالحارس ما كانش بيتفعّل هنا والتست بتفشل على حاجة
        // مالهاش علاقة بالكود. بنفضّي الكاش ونتأكد إن الجهاز مالك قبل المحاولة.
        StoreInfo.invalidateRole()
        val db = AndroidDb.get(ctx)
        val (repId, e) = db.addMember(Role.OWNER, "مندوب", "01000000071", Role.REP.key)
        assertNull(e)
        assertEquals("جهاز جديد = مالك", Role.OWNER, StoreInfo.roleOf(ctx))

        // ١) بلا رقم سري: مرفوض، والجهاز ما اتربطش والفلتر ما اتقفلش
        assertEquals(StoreInfo.PIN_REQUIRED, StoreInfo.adoptMember(ctx, repId!!, Role.REP.key))
        assertNull("الجهاز مش مربوط", StoreInfo.deviceMemberId(ctx))
        assertFalse("والفلتر ما اتقفلش", StoreInfo.repScope(ctx).filtering)
        assertTrue("وكل المستندات لسه ظاهرة", StoreInfo.canSee(ctx, "member-other"))

        // ٢) برقم غلط: زي ما هو
        assertNull(StoreInfo.setRolePin(ctx, "123456"))
        assertEquals(StoreInfo.PIN_REQUIRED, StoreInfo.adoptMember(ctx, repId, Role.REP.key, ownerPin = "000000"))
        assertNull(StoreInfo.deviceMemberId(ctx))
        assertFalse(StoreInfo.repScope(ctx).filtering)

        // ٣) برقم صاحب الحساب: يعدّي — صاحب الحساب هو اللي قرر
        assertNull(StoreInfo.adoptMember(ctx, repId, Role.REP.key, ownerPin = "123456"))
        assertEquals("بقى مربوط بالعضو", repId, StoreInfo.deviceMemberId(ctx))
        assertTrue("والفلتر اشتغل", StoreInfo.repScope(ctx).filtering)
    }

    @Test
    fun the_owner_pin_puts_the_device_back_to_the_owner() {
        // «افصل الجهاز عن العضو» كان بيشيل الربط ويسيب الدور مندوب — يعني تليفون بلا مالك.
        val db = AndroidDb.get(ctx)
        linkedRep(db)
        assertEquals(MemberState.ACTIVE, StoreInfo.memberState(ctx))
        StoreInfo.exitToOwner(ctx)
        assertNull("مش مربوطة بعضو", StoreInfo.deviceMemberId(ctx))
        assertEquals(MemberState.NOT_LINKED, StoreInfo.memberState(ctx))
        assertFalse("والفلتر اتفتح", StoreInfo.repScope(ctx).filtering)
        assertTrue("والمستندات كلها ظاهرة", StoreInfo.canSee(ctx, "member-other"))
    }

    @Test
    fun closing_the_membership_does_not_delete_a_single_row() {
        val db = AndroidDb.get(ctx)
        val id = linkedRep(db)
        val party = db.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val before = db.partyTotals("customer").second
        assertNull(db.setMemberLocked(Role.OWNER, id, true))
        assertEquals("الحالة اتقفلت", MemberState.LOCKED, StoreInfo.memberState(ctx))
        assertEquals("مفيش صف اتشال", before, db.partyTotals("customer").second)
        assertEquals("العميل لسه موجود", "عميل", db.partyById(party)?.name)
        // ولو المالك رجّعه، الأمور ترجع زي ما كانت
        assertNull(db.setMemberLocked(Role.OWNER, id, false))
        assertEquals(MemberState.ACTIVE, StoreInfo.memberState(ctx))
    }
}
