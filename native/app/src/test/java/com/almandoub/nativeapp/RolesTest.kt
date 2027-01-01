package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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
        // **التعديل والنسخ مفتوحين للمشرف على شغله، والحذف مقفول** (قرار مينا ١ يناير ٢٠٢٧)
        assertTrue(permissionDefault(Role.SUPERVISOR, "invoice_edit_delete"))
        assertFalse(permissionDefault(Role.SUPERVISOR, "invoice_delete"))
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

    /** **الوظايف السبع** (١ يناير ٢٠٢٧): كل واحدة ليها مفاتيحها، والمالك هو اللي بيوزّعها. */
    @Test
    fun the_seven_jobs_have_their_own_defaults() {
        // أمين المخزن: مخزون وجرد وتحويل ومشتريات، ومفيش فلوس
        assertTrue(permissionDefault(Role.STOREKEEPER, "stock_adjust"))
        assertTrue(permissionDefault(Role.STOREKEEPER, "stock_transfer"))
        assertTrue(permissionDefault(Role.STOREKEEPER, "purchase_invoices"))
        assertFalse(permissionDefault(Role.STOREKEEPER, "collections"))
        assertFalse(permissionDefault(Role.STOREKEEPER, "invoice_create"))
        // أمين الخزنة: خزنة وقبض وصرف وشيكات
        assertTrue(permissionDefault(Role.CASHIER, "cashbox_move"))
        assertTrue(permissionDefault(Role.CASHIER, "cheques"))
        assertTrue(permissionDefault(Role.CASHIER, "collections"))
        assertFalse(permissionDefault(Role.CASHIER, "stock_adjust"))
        // المحاسب: أرباح وتكلفة وأرصدة
        assertTrue(permissionDefault(Role.ACCOUNTANT, "profits"))
        assertTrue(permissionDefault(Role.ACCOUNTANT, "purchase_cost"))
        assertTrue(permissionDefault(Role.ACCOUNTANT, "party_balances"))
        assertFalse(permissionDefault(Role.ACCOUNTANT, "invoice_create"))
        // المراجع: بيشوف بس
        assertTrue(permissionDefault(Role.AUDITOR, "audit"))
        assertTrue(permissionDefault(Role.AUDITOR, "profits"))
        assertFalse(permissionDefault(Role.AUDITOR, "cashbox_move"))
        assertFalse(permissionDefault(Role.AUDITOR, "stock_adjust"))
        assertFalse(permissionDefault(Role.AUDITOR, "invoice_delete"))
        // المالك بيوزّع السبعة كلهم، وغيره ما بيوزّعش
        for (r in Role.assignable) assertTrue(r.label, canChangeRole(Role.OWNER, Role.REP, r))
        assertFalse(canChangeRole(Role.MANAGER, Role.REP, Role.CASHIER))
        assertFalse(canChangeRole(Role.OWNER, Role.REP, Role.OWNER))
        assertEquals(7, Role.assignable.size)
    }

    /**
     * **الوظايف الوظيفية بره السلسلة الإدارية** (قرار مينا ١ يناير ٢٠٢٧): المحاسب بياخد
     * الأرباح والمناديب لأ، فما ينفعش يتقفل عليه حاجة المناديب مفتقدينها.
     */
    @Test
    fun the_function_roles_are_outside_the_management_chain() {
        val managerClosed = PermissionRows(roles = mapOf("manager:stock" to false))
        // السلسلة شغالة جواها: المشرف والمناديب بيتقفلوا لأن اللي فوقهم مقفول
        assertFalse(allowedFor(managerClosed, person(Role.SUPERVISOR), "stock"))
        assertFalse(allowedFor(managerClosed, person(Role.REP), "stock"))
        // والوظايف الوظيفية ما بتتأثرش — بره السلسلة
        assertTrue(allowedFor(managerClosed, person(Role.STOREKEEPER), "stock"))
        val repClosed = PermissionRows(roles = mapOf("rep:profits" to false, "supervisor:profits" to false))
        assertTrue(allowedFor(repClosed, person(Role.ACCOUNTANT), "profits"))
        assertFalse(allowedFor(repClosed, person(Role.REP), "profits"))
    }

    /** **كل مفتاح ليه سطر في المصفوفة**، ومفتاح مش معروف = مقفول. */
    @Test
    fun every_key_has_a_default_and_an_unknown_key_is_closed() {
        for (k in PERMISSION_KEYS) {
            assertTrue(k.key, permissionDefault(Role.OWNER, k.key))
            assertTrue(k.key, permissionDefault(Role.MANAGER, k.key))
        }
        assertFalse(permissionDefault(Role.REP, "مفتاح_مش_موجود"))
        assertFalse(permissionDefault(Role.AUDITOR, "مفتاح_مش_موجود"))
        assertEquals(PERMISSION_KEYS.size, PERMISSION_KEYS.map { it.key }.toSet().size)
    }

    /** **القفل من فوق**: المالك يعرف إن مفتاح الوظيفة مقفول لأن اللي فوقها مقفول. */
    @Test
    fun a_key_closed_up_the_chain_says_so() {
        val rows = PermissionRows(roles = mapOf("manager:stock" to false))
        assertTrue(blockedByChain(rows, Role.REP, "stock"))
        assertTrue(blockedByChain(rows, Role.SUPERVISOR, "stock"))
        assertFalse(blockedByChain(rows, Role.MANAGER, "stock"))
        // الوظايف الوظيفية بره السلسلة: مفيش قفل من فوق
        assertFalse(blockedByChain(rows, Role.STOREKEEPER, "stock"))
    }

    /** **الوظيفة الجديدة** (١ يناير ٢٠٢٧): تبدأ كله مقفول، والمالك والمدير بس بيضيفوها. */
    @Test
    fun a_new_role_starts_closed_and_only_owner_or_manager_adds_it() {
        // مفتاح مش من السبعة = مفيش افتراضي مفتوح (ما بيورثش افتراضي المندوب)
        for (k in PERMISSION_KEYS) assertFalse(k.key, permissionDefault("custom-1", k.key))
        assertTrue(permissionDefault("owner", "profits"))

        val built = listOf(RoleInfo("owner", "المالك", true, 0), RoleInfo("rep", "مندوب", true, 1))
        assertNull(newRoleRefusal(Role.OWNER, "مسؤول تسويق", built))
        assertNull(newRoleRefusal(Role.MANAGER, "مسؤول تسويق", built))
        assertNotNull(newRoleRefusal(Role.REP, "مسؤول تسويق", built))
        assertEquals("فيه وظيفة بالاسم ده.", newRoleRefusal(Role.OWNER, " مندوب ", built))
        assertNotNull(newRoleRefusal(Role.OWNER, "   ", built))

        // الحذف: الأساسية ما بتتشالش، واللي عليها أعضاء كمان
        assertEquals(
            "الوظايف الأساسية ما بتتشالش.",
            removeRoleRefusal(Role.OWNER, RoleInfo("rep", "مندوب", true, 1), 0),
        )
        val custom = RoleInfo("custom-1", "مسؤول تسويق", false, 9)
        assertNotNull(removeRoleRefusal(Role.OWNER, custom, 3))
        assertNull(removeRoleRefusal(Role.MANAGER, custom, 0))

        // تغيير دور عضو لمفتاح جديد
        val known = setOf("rep", "custom-1", "owner")
        assertTrue(canChangeRoleKey(Role.OWNER, "rep", "custom-1", known))
        assertFalse(canChangeRoleKey(Role.OWNER, "rep", "ghost", known))
        assertFalse(canChangeRoleKey(Role.MANAGER, "rep", "custom-1", known))
        assertFalse(canChangeRoleKey(Role.OWNER, "custom-1", "owner", known))
    }

    /** **الوظيفة الجديدة بره السلسلة**: ما بتتقفلش بحاجة اللي فوقها في الإدارة. */
    @Test
    fun a_custom_role_is_outside_the_chain() {
        val rows = PermissionRows(roles = mapOf("manager:stock" to false))
        assertTrue(blockedByChainKey(rows, "rep", "stock"))
        assertFalse(blockedByChainKey(rows, "custom-1", "stock"))
    }
}
