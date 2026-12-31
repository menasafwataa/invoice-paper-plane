package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **الأدوار منقولة من البرنامج الحالي** — الاختبارات دي هي نفس حالات الويب
 * (`permission-hierarchy.test.ts`، `supervisor-scope.test.ts`، `rep-scope.test.ts`).
 */
class RolesTest {

    private fun person(role: Role) = Person("u-${role.key}", role.key, role)

    @Test
    fun unknown_role_is_the_lowest() {
        assertEquals(Role.REP, Role.of(null))
        assertEquals(Role.REP, Role.of("superadmin"))
        assertEquals(Role.SUPERVISOR, Role.of("supervisor"))
    }

    @Test
    fun rep_defaults_close_suppliers_cost_purchase_profits_and_management() {
        assertFalse(permissionDefault(Role.REP, "suppliers"))
        assertFalse(permissionDefault(Role.REP, "purchase_cost"))
        assertFalse(permissionDefault(Role.REP, "purchase_invoices"))
        assertFalse(permissionDefault(Role.REP, "profits"))
        assertFalse(permissionDefault(Role.REP, "users"))
        assertFalse(permissionDefault(Role.REP, "settings"))
        assertFalse(permissionDefault(Role.REP, "backup"))
        assertFalse(permissionDefault(Role.REP, "other_reps_invoices"))
        // وتعديل/حذف فواتيره هو مفتوح، والعملاء والأصناف مشتركة
        assertTrue(permissionDefault(Role.REP, "invoice_edit_delete"))
        assertTrue(permissionDefault(Role.REP, "customers"))
        assertTrue(permissionDefault(Role.REP, "products"))
    }

    @Test
    fun supervisor_sees_his_reps_work_and_not_the_company_money() {
        assertTrue(permissionDefault(Role.SUPERVISOR, "customers"))
        assertTrue(permissionDefault(Role.SUPERVISOR, "products"))
        assertTrue(permissionDefault(Role.SUPERVISOR, "stock"))
        assertTrue(permissionDefault(Role.SUPERVISOR, "reports"))
        assertFalse(permissionDefault(Role.SUPERVISOR, "suppliers"))
        assertFalse(permissionDefault(Role.SUPERVISOR, "purchase_cost"))
        assertFalse(permissionDefault(Role.SUPERVISOR, "profits"))
        assertFalse(permissionDefault(Role.SUPERVISOR, "invoice_edit_delete"))
    }

    @Test
    fun manager_is_open_like_the_owner_by_default() {
        for (k in PERMISSION_KEYS) assertTrue(k.key, permissionDefault(Role.MANAGER, k.key))
        for (k in PERMISSION_KEYS) assertTrue(k.key, permissionDefault(Role.OWNER, k.key))
    }

    @Test
    fun a_lower_role_never_gets_what_a_higher_role_lacks() {
        val rows = PermissionRows(
            roles = mapOf("rep:invoice_edit_delete" to true, "supervisor:invoice_edit_delete" to false),
        )
        assertFalse(allowedFor(rows, person(Role.REP), "invoice_edit_delete"))
        val rows2 = PermissionRows(
            roles = mapOf("supervisor:invoice_edit_delete" to true, "rep:invoice_edit_delete" to false),
        )
        assertTrue(allowedFor(rows2, person(Role.SUPERVISOR), "invoice_edit_delete"))
        assertFalse(allowedFor(rows2, person(Role.REP), "invoice_edit_delete"))
    }

    @Test
    fun owner_is_always_open_and_a_user_row_wins() {
        assertTrue(allowedFor(PermissionRows(), person(Role.OWNER), "anything"))
        val rows = PermissionRows(users = mapOf("u-rep:suppliers" to true))
        assertTrue(allowedFor(rows, person(Role.REP), "suppliers"))
    }

    @Test
    fun screens_are_open_view_or_closed() {
        val rep = person(Role.REP)
        val rows = PermissionRows()
        // شاشة مقفولة
        assertEquals(AccessState.CLOSED, screenState(rows, rep, "suppliers", listOf("suppliers")))
        // مفتوحة وأوامرها مفتوحة
        assertEquals(AccessState.OPEN, screenState(rows, rep, "reports", listOf("reports")))
        // مفتوحة وأوامرها كلها مقفولة ⇒ يشوف بس
        assertEquals(AccessState.VIEW, screenState(rows, rep, "reports", listOf("suppliers", "profits")))
        assertEquals(AccessState.VIEW, commandState(AccessState.OPEN, false))
        assertEquals(AccessState.CLOSED, commandState(AccessState.CLOSED, false))
    }

    @Test
    fun rep_scope_hides_everyone_elses_documents() {
        val scope = computeRepScope(Role.REP, "u-1")
        assertTrue(scope.filtering)
        assertTrue(rowVisibleToRep("u-1", scope))
        assertFalse(rowVisibleToRep("u-2", scope))
        // صف بلا مالك (المستورد والقديم) مخفي عن المندوب
        assertFalse(rowVisibleToRep(null, scope))
        // المدير والمالك من غير فلتر
        assertFalse(computeRepScope(Role.MANAGER, "u-1").filtering)
        assertFalse(computeRepScope(Role.OWNER, "u-1").filtering)
        // شركة مستخدم واحد: مفيش فلتر أصلًا
        assertFalse(currentRepScope(Role.REP, "u-1", localOnly = true).filtering)
        // ومشرف برضه بيفلتر لمندوبيه — بيشوف اللي اتعيّن له بس
        assertTrue(supervisorSeesRep(listOf("rep-1"), "rep-1"))
        assertFalse(supervisorSeesRep(listOf("rep-1"), "rep-2"))
        assertFalse(supervisorSeesRep(emptyList(), "rep-1"))
    }

    @Test
    fun only_the_owner_changes_roles_and_ownership_never_moves_this_way() {
        assertTrue(canChangeRole(Role.OWNER, Role.REP, Role.MANAGER))
        assertFalse(canChangeRole(Role.MANAGER, Role.REP, Role.SUPERVISOR))
        assertFalse(canChangeRole(Role.OWNER, Role.OWNER, Role.MANAGER))
        assertFalse(canChangeRole(Role.OWNER, Role.REP, Role.OWNER))
        assertEquals("تغيير الأدوار لصاحب الحساب بس.", roleChangeRefusal(Role.MANAGER, Role.REP, Role.MANAGER))
        assertFalse(canRemoveMember(Role.OWNER, isSelf = true))
        assertTrue(canRemoveMember(Role.OWNER, isSelf = false))
    }

    /**
     * **وضع المستخدم الواحد = مفيش فلتر** — نفس قاعدة الويب بالحرف: الفلتر بيتقفل لما مفيش فريق،
     * وبيشتغل أول ما يبقى فيه أعضاء.
     */
    @Test
    fun single_user_company_has_no_rep_filter() {
        val oneUser = currentRepScope(Role.REP, "u-1", localOnly = true)
        assertFalse(oneUser.filtering)
        val withTeam = currentRepScope(Role.REP, "u-1", localOnly = false)
        assertTrue(withTeam.filtering)
        // والمالك والمدير من غير فلتر في الحالتين
        assertFalse(currentRepScope(Role.OWNER, "u-1", localOnly = false).filtering)
        assertFalse(currentRepScope(Role.MANAGER, "u-1", localOnly = false).filtering)
    }
}
