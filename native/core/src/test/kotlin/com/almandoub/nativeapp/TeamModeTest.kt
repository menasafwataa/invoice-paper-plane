package com.almandoub.nativeapp

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **فلتر المستندات** (٢ يناير ٢٠٢٧): متى يشتغل؟
 *
 * شرطين بس: **الجهاز مربوط بعضو**، و**العضو مش المالك**. مفيش شرط على عدد الأعضاء — صاحب الحساب
 * مش صف في `members`، فشركة فيها المالك ومندوب واحد عددها ١، والشرط الزيادة كان بيخلّي الفلتر
 * مقفول والمندوب يشوف مستندات المالك.
 *
 * قبل كده `StoreInfo.isLocalOnly` كانت تفضيل بافتراضي `true` ومالهاش ولا نداء، فالفلتر كان مقفول
 * على طول: المندوب بيشوف مستندات كل الناس.
 */
class TeamModeTest {

    @Test
    fun the_filter_needs_a_linked_member_that_is_not_the_owner() {
        assertTrue("جهاز لسه ما دخلش بكود", singleUserMode(null))
        assertTrue("جهاز المالك", singleUserMode(Role.OWNER.key))
        assertFalse("مندوب مربوط — حتى لو هو العضو الوحيد", singleUserMode(Role.REP.key))
        assertFalse("محاسب مربوط", singleUserMode(Role.ACCOUNTANT.key))
        assertFalse("وظيفة مخصّصة", singleUserMode("custom-abc"))
    }

    @Test
    fun a_rep_filters_and_a_books_role_does_not() {
        assertFalse("وضع المستخدم الواحد", currentRepScope(Role.REP, "m1", localOnly = true).filtering)
        assertTrue("فريق", currentRepScope(Role.REP, "m1", localOnly = false).filtering)
        assertTrue(computeRepScope(Role.SUPERVISOR, "m1").filtering)
        assertTrue("دور مش معروف بيضيّق", computeRepScope(null, "m1").filtering)
        assertFalse("جهاز بلا هوية ما بيخبّيش", computeRepScope(Role.REP, null).filtering)
        // **المحاسب والمراجع والمدير والمالك بيشوفوا كل المستندات**
        assertFalse(computeRepScope(Role.ACCOUNTANT, "m1").filtering)
        assertFalse(computeRepScope(Role.AUDITOR, "m1").filtering)
        assertFalse(computeRepScope(Role.MANAGER, "m1").filtering)
        assertFalse(computeRepScope(Role.OWNER, "m1").filtering)
    }

    @Test
    fun books_roles_are_the_two_reviewing_ones() {
        assertTrue(isBooksRole(Role.ACCOUNTANT))
        assertTrue(isBooksRole(Role.AUDITOR))
        assertFalse(isBooksRole(Role.MANAGER))
        assertFalse(isBooksRole(Role.REP))
        assertFalse(isBooksRole(null))
    }

    @Test
    fun a_filtering_scope_hides_other_peoples_documents() {
        val mine = RepScope(true, "m1")
        assertFalse("مستند مندوب تاني", docVisibleToRep("m2", mine, "m1"))
        assertTrue("مستندي", docVisibleToRep("m1", mine, "m1"))
        assertTrue("صف قديم بلا مالك ما بيخبّيش", docVisibleToRep(null, mine, "m1"))
    }
}
