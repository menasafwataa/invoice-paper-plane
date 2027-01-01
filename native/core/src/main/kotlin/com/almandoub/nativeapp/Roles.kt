package com.almandoub.nativeapp

/**
 * **الأدوار والصلاحيات — منقولة من البرنامج الحالي حرف بحرف**، مش مخترعة هنا.
 *
 * المصادر اللي اتنقلت منها: `src/lib/permissions.ts`، `src/lib/permission-matrix.ts`،
 * `src/lib/permissions-device.ts`، `src/lib/rep-scope.ts`.
 *
 * الأربعة أدوار: مالك · مدير · مشرف · مندوب.
 * - المندوب: فواتيره وتقاريره هو بس، والعملاء والأصناف مشتركة، والرصيد اللي بيشوفه من فواتيره هو
 *   بس والافتتاحي صفر، والموردين وتكلفة الشراء وفواتير الشراء والأرباح مقفولين.
 * - المشرف: شغل المناديب المتعيّنين عليه بس، وفلوس الشركة مقفولة.
 * - المدير والمالك: كل حاجة.
 *
 * الدوال هنا نقيّة: مدخلات داخلة، قرار خارجة — عشان تتختبر من غير شاشة.
 */
enum class Role(val key: String, val label: String) {
    OWNER("owner", "المالك"),
    MANAGER("manager", "مدير"),
    SUPERVISOR("supervisor", "مشرف"),
    REP("rep", "مندوب");

    companion object {
        /** أي قيمة غريبة أو مجهولة = أقل صلاحية (مندوب)، زي `roleOf` في الويب. */
        fun of(value: String?): Role = entries.firstOrNull { it.key == value } ?: REP
    }
}

/** **وظيفة في الفريق**: الثمانية الأساسية أو وظيفة عملها المالك. */
data class RoleInfo(val key: String, val name: String, val builtIn: Boolean, val sort: Int)

/** الوظائف الأساسية الثمانية — بتتزرع مرة واحدة في جدول `roles`. */
val BUILT_IN_ROLES: List<RoleInfo> = listOf(
    RoleInfo("owner", "المالك", true, 10),
    RoleInfo("manager", "مدير", true, 20),
    RoleInfo("supervisor", "مشرف", true, 30),
    RoleInfo("rep", "مندوب", true, 40),
    RoleInfo("storekeeper", "أمين مخزن", true, 50),
    RoleInfo("cashier", "أمين خزنة", true, 60),
    RoleInfo("accountant", "محاسب", true, 70),
    RoleInfo("auditor", "مراجع حسابات", true, 80),
)

/** القدرات العامة لكل دور — نفس `capabilities()` في الويب. */
data class Capabilities(
    val manageTeam: Boolean,
    val manageCompany: Boolean,
    val seeAllDocuments: Boolean,
    val seeRepReports: Boolean,
    val setTargets: Boolean,
    val seeCompanyBalances: Boolean,
)

fun capabilities(role: Role): Capabilities {
    val admin = role == Role.OWNER || role == Role.MANAGER
    val supervisor = role == Role.SUPERVISOR
    return Capabilities(
        manageTeam = role == Role.OWNER,
        manageCompany = admin,
        seeAllDocuments = admin,
        seeRepReports = admin || supervisor,
        setTargets = role == Role.OWNER,
        seeCompanyBalances = admin || supervisor,
    )
}

/** تغيير الدور: المالك بس، وما بيلمسش صاحب الحساب، والملكية بتتنقل من زر تاني. */
fun canChangeRole(actor: Role, target: Role, next: Role): Boolean {
    if (actor != Role.OWNER) return false
    if (target == Role.OWNER || next == Role.OWNER) return false
    return next == Role.MANAGER || next == Role.SUPERVISOR || next == Role.REP
}

fun canRemoveMember(actor: Role, isSelf: Boolean): Boolean = actor == Role.OWNER && !isSelf

/** الأفعال اللي بتتاخد على عضو في الفريق. */
enum class TeamAction(val label: String) {
    ADD("إضافة عضو"),
    REMOVE("حذف عضو"),
    SET_ROLE("تغيير دور"),
    LOCK("قفل عضو"),
}

/**
 * **قاعدة الفريق في مكان واحد**: كل فعل على عضو بيمر من هنا — إضافة، حذف، تغيير دور، قفل.
 *
 * - الفريق والأدوار **لصاحب الحساب بس** (`manageTeam`)، فمندوب ما بيضيفش عضو ولا يعمل نفسه مدير.
 * - **صاحب الحساب محمي**: ما بيتقفلش، ما بيتشالش، ودوره ما بيتغيّرش من هنا.
 *
 * قبل كده القفل (`setMemberLocked`) والإضافة (`saveMember`) كانوا من غير أي فحص — أي حد يقدر
 * يقفل زميله لو وصل للشاشة.
 */
fun teamRefusal(actor: Role, action: TeamAction, targetRole: Role? = null): String? {
    if (!capabilities(actor).manageTeam) return "${action.label} لصاحب الحساب بس."
    if (targetRole == Role.OWNER) return "صاحب الحساب ما بيتقفلش ولا بيتشالش ولا دوره بيتغيّر."
    return null
}

/** سبب الرفض بالعربي، أو null لو مسموح — الشاشة بتقول السبب بدل ما الزرار ما يعملش حاجة. */
fun roleChangeRefusal(actor: Role, target: Role, next: Role): String? {
    if (canChangeRole(actor, target, next)) return null
    if (actor != Role.OWNER) return "تغيير الأدوار لصاحب الحساب بس."
    if (target == Role.OWNER || next == Role.OWNER) return "الملكية بتتنقل من زر «نقل الملكية»، مش بتغيير الدور."
    return "الدور المطلوب مش من الأدوار المتاحة."
}

/** المفاتيح الـ٢١ بنفس الاسم والترتيب اللي في القاعدة والويب. */
data class PermissionKey(val key: String, val label: String, val sort: Int)

val PERMISSION_KEYS: List<PermissionKey> = listOf(
    PermissionKey("suppliers", "الموردين", 10),
    PermissionKey("purchase_cost", "أسعار الشراء والتكلفة", 20),
    PermissionKey("profits", "الأرباح", 30),
    PermissionKey("reports", "التقارير", 40),
    PermissionKey("other_reps_invoices", "فواتير المناديب التانيين", 50),
    PermissionKey("party_balances", "أرصدة العملاء", 60),
    PermissionKey("invoice_edit_delete", "تعديل وحذف الفواتير", 70),
    PermissionKey("backup", "النسخ الاحتياطي والاستعادة", 80),
    PermissionKey("users", "إدارة المستخدمين", 90),
    PermissionKey("price_lists", "قوائم الأسعار", 100),
    PermissionKey("cheques", "الشيكات", 110),
    PermissionKey("expenses", "المصروفات", 120),
    PermissionKey("customers", "العملاء", 130),
    PermissionKey("products", "الأصناف", 140),
    PermissionKey("stock", "المخزون", 150),
    PermissionKey("orders", "الطلبات", 160),
    PermissionKey("visits", "الزيارات", 170),
    PermissionKey("collections", "التحصيلات", 180),
    PermissionKey("settings", "الإعدادات", 190),
    PermissionKey("activations", "طلبات التفعيل", 200),
    PermissionKey("purchase_invoices", "فواتير الشراء", 210),
)

fun permissionLabel(key: String): String = PERMISSION_KEYS.firstOrNull { it.key == key }?.label ?: key

private val REP_CLOSED = setOf(
    "suppliers", "purchase_cost", "purchase_invoices", "profits",
    "users", "settings", "backup", "other_reps_invoices",
)

private val SUPERVISOR_CLOSED = setOf(
    "suppliers", "purchase_cost", "purchase_invoices", "profits", "cheques",
    "collections", "invoice_edit_delete", "backup", "users", "settings", "price_lists",
)

/** نفس `permissionDefault()` في الويب بالحرف. */
fun permissionDefault(role: Role, key: String): Boolean = when (role) {
    Role.OWNER -> true
    Role.MANAGER -> true
    Role.REP -> key !in REP_CLOSED
    Role.SUPERVISOR -> key !in SUPERVISOR_CLOSED
}

/** صفوف الصلاحيات: `role:key` و`userId:key` — زي ما هي في القاعدة. */
data class PermissionRows(
    val roles: Map<String, Boolean> = emptyMap(),
    val users: Map<String, Boolean> = emptyMap(),
)

data class Person(val userId: String, val name: String, val role: Role)

private val ROLE_ORDER = listOf(Role.OWNER, Role.MANAGER, Role.SUPERVISOR, Role.REP)

private fun roleAllows(rows: PermissionRows, role: Role, key: String): Boolean {
    if (role == Role.OWNER) return true
    rows.roles["${role.key}:$key"]?.let { return it }
    return permissionDefault(role, key)
}

/** دور أدنى ما يملكش حاجة مش عند اللي فوقه — قاعدة ٢٦ ديسمبر، بتتنفّذ عند القراءة. */
private fun blockedFromAbove(rows: PermissionRows, role: Role, key: String): Boolean {
    val at = ROLE_ORDER.indexOf(role)
    if (at <= 0) return false
    return ROLE_ORDER.subList(0, at).any { !roleAllows(rows, it, key) }
}

fun allowedFor(rows: PermissionRows, person: Person, key: String?): Boolean {
    if (key == null) return true
    if (person.role == Role.OWNER) return true
    rows.users["${person.userId}:$key"]?.let { return it }
    if (blockedFromAbove(rows, person.role, key)) return false
    rows.roles["${person.role.key}:$key"]?.let { return it }
    return permissionDefault(person.role, key)
}

enum class AccessState(val label: String) { OPEN("يفتح"), VIEW("يشوف بس"), CLOSED("مقفول") }

fun screenState(rows: PermissionRows, person: Person, gate: String?, commandKeys: List<String?>): AccessState {
    if (!allowedFor(rows, person, gate)) return AccessState.CLOSED
    if (commandKeys.isEmpty()) return AccessState.OPEN
    return if (commandKeys.any { allowedFor(rows, person, it) }) AccessState.OPEN else AccessState.VIEW
}

fun commandState(screen: AccessState, allowed: Boolean): AccessState =
    if (allowed) AccessState.OPEN else if (screen == AccessState.CLOSED) AccessState.CLOSED else AccessState.VIEW

/**
 * **نطاق المندوب**: بيشوف مستنداته هو بس. الدور المجهول ما بيفتحش كل حاجة — بيضيّق.
 * صف بلا مالك (المستورد والقديم) مخفي عن المندوب، زي `rowVisibleToRep`.
 */
data class RepScope(val filtering: Boolean, val userId: String?)

fun computeRepScope(role: Role?, userId: String?): RepScope {
    if (userId == null) return RepScope(false, null)
    if (role == Role.OWNER || role == Role.MANAGER) return RepScope(false, userId)
    return RepScope(true, userId)
}

/** الشركة ذات المستخدم الواحد: مفيش «شغل حد تاني» يتخبى، فالفلتر بيتقفل. */
fun currentRepScope(role: Role?, userId: String?, localOnly: Boolean): RepScope =
    if (localOnly) RepScope(false, userId) else computeRepScope(role, userId)

fun rowVisibleToRep(ownerId: String?, scope: RepScope): Boolean {
    if (!scope.filtering) return true
    if (ownerId.isNullOrBlank()) return false
    return ownerId == scope.userId
}

/**
 * **المشرف**: بيشوف المناديب المتعيّنين عليه بس، والافتراضي مافيش حد — مش الكل.
 */
fun supervisorSeesRep(assigned: List<String>, repId: String): Boolean = assigned.contains(repId)
