package com.almandoub.nativeapp

import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **قواعد الفريق**: صاحب الحساب بس بيضيف/يشيل/يغيّر دور/يقفل — ومندوب ما يقدرش يعمل نفسه مدير
 * ولا يقفل زميله. وكانت القفل والإضافة من غير أي فحص قبل كده.
 */
class TeamRulesTest {

    @Test
    fun only_the_owner_manages_the_team() {
        for (action in TeamAction.values()) {
            assertNull("المالك: ${action.label}", teamRefusal(Role.OWNER, action, Role.REP))
            assertTrue("مدير ما يقدرش: ${action.label}", teamRefusal(Role.MANAGER, action, Role.REP) != null)
            assertTrue("مشرف ما يقدرش: ${action.label}", teamRefusal(Role.SUPERVISOR, action, Role.REP) != null)
            assertTrue("مندوب ما يقدرش: ${action.label}", teamRefusal(Role.REP, action, Role.REP) != null)
        }
    }

    /** مندوب بيحاول يعمل نفسه مدير: مرفوض من أول خطوة (مش بيضيف عضو أصلًا). */
    @Test
    fun a_rep_cannot_add_a_member_and_promote_himself() {
        val r = teamRefusal(Role.REP, TeamAction.ADD)
        assertTrue(r != null && r.contains("صاحب الحساب"))
        // وحتى لو عضو موجود: مندوب ما يغيّرش دوره
        assertTrue(teamRefusal(Role.REP, TeamAction.SET_ROLE, Role.REP) != null)
    }

    @Test
    fun the_owner_himself_is_protected_from_lock_remove_and_role_change() {
        for (action in listOf(TeamAction.LOCK, TeamAction.REMOVE, TeamAction.SET_ROLE)) {
            val r = teamRefusal(Role.OWNER, action, Role.OWNER)
            assertTrue("${action.label}: محمي", r != null && r.contains("صاحب الحساب"))
        }
    }
}
