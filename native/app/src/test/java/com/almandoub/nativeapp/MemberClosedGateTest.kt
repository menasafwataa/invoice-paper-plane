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
        assertNull(StoreInfo.adoptMember(ctx, id!!, Role.REP.key))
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
