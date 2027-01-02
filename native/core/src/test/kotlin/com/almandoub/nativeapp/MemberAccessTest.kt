package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **حالة العضوية** (٢ يناير ٢٠٢٧): الجهاز المربوط بعضو اتشال أو اتقفل ⇒ البرنامج يتقفل.
 *
 * القرار نقي هنا عشان الشاشات كلها تسأل نفس السؤال، وما ينزلش حد «مندوب» وهو مش من الشركة.
 */
class MemberAccessTest {

    @Test
    fun a_device_that_is_not_linked_is_normal() {
        assertEquals(MemberState.NOT_LINKED, memberStateOf(null, false, false))
        assertEquals(MemberState.NOT_LINKED, memberStateOf("  ", true, false))
        assertFalse(MemberState.NOT_LINKED.closesTheApp)
    }

    @Test
    fun an_active_member_is_normal() {
        assertEquals(MemberState.ACTIVE, memberStateOf("m1", true, false))
        assertFalse(MemberState.ACTIVE.closesTheApp)
    }

    @Test
    fun linking_a_member_never_downgrades_without_the_owner_pin() {
        // **عيب ٤٥**: الربط بينزّل الدور ومش بيرقّيه.
        assertTrue("مالك → مندوب", adoptNeedsOwnerPin(Role.OWNER, Role.REP))
        assertTrue("مالك → مدير", adoptNeedsOwnerPin(Role.OWNER, Role.MANAGER))
        assertTrue("مدير → مندوب", adoptNeedsOwnerPin(Role.MANAGER, Role.REP))
        assertTrue("مشرف → مندوب", adoptNeedsOwnerPin(Role.SUPERVISOR, Role.REP))
        assertFalse("مندوب → مدير (ترقية)", adoptNeedsOwnerPin(Role.REP, Role.MANAGER))
        assertFalse("مندوب → مندوب", adoptNeedsOwnerPin(Role.REP, Role.REP))
        assertFalse("مندوب → أمين خزنة (زي بعض)", adoptNeedsOwnerPin(Role.REP, Role.CASHIER))
    }

    @Test
    fun the_role_rank_matches_the_admin_chain() {
        assertTrue(roleRank(Role.OWNER) > roleRank(Role.MANAGER))
        assertTrue(roleRank(Role.MANAGER) > roleRank(Role.SUPERVISOR))
        assertTrue(roleRank(Role.SUPERVISOR) > roleRank(Role.REP))
        assertEquals(roleRank(Role.REP), roleRank(Role.ACCOUNTANT))
    }

    @Test
    fun a_removed_member_closes_the_app() {
        assertEquals(MemberState.REMOVED, memberStateOf("m1", false, false))
        assertTrue(MemberState.REMOVED.closesTheApp)
    }

    @Test
    fun a_locked_member_closes_the_app_too() {
        assertEquals(MemberState.LOCKED, memberStateOf("m1", true, true))
        assertTrue(MemberState.LOCKED.closesTheApp)
    }
}
