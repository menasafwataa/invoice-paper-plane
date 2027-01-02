package com.almandoub.nativeapp

/**
 * **الأدوار والصلاحيات — منقولة من البرنامج الحالي حرف بحرف**، مش مخترعة هنا.
 *
 * المصادر اللي اتنقلت منها: `src/lib/permissions.ts`، `src/lib/permission-matrix.ts`،
 * `src/lib/permissions-device.ts`، `src/lib/rep-scope.ts`.
 *
 * **٨ أدوار (١ يناير ٢٠٢٧)**: مالك · مدير · مشرف · مندوب — دي السلسلة الإدارية. وفوق جنبها
 * أمين مخزن · أمين خزنة · محاسب · مراجع حسابات — وظايف بتاخد صلاحياتها من المصفوفة تحت،
 * **ومش تحت المناديب** (قرار مينا): المحاسب بياخد الأرباح والمناديب لأ، فما ينفعش يتقفل عليه
 * حاجة المناديب مفتقدينها.
 * - المندوب: فواتيره وتقاريره هو بس، والعملاء والأصناف مشتركة، والرصيد اللي بيشوفه من فواتيره هو
 *   بس والافتتاحي صفر، والموردين وتكلفة الشراء وفواتير الشراء والأرباح مقفولين.
 * - المشرف: شغل المناديب المتعيّنين عليه بس، وفلوس الشركة مقفولة.
 * - المدير والمالك: كل حاجة.
 * - الصلاحيات كلها بيد المالك: بيعيّن لكل وظيفة، ولكل شخص بالاسم، والصفوف المحفوظة بتغلب
 *   المصفوفة الافتراضية.
 *
 * الدوال هنا نقيّة: مدخلات داخلة، قرار خارجة — عشان تتختبر من غير شاشة.
 */
enum class Role(val key: String, val label: String) {
    OWNER("owner", "المالك"),
    MANAGER("manager", "مدير"),
    SUPERVISOR("supervisor", "مشرف"),
    REP("rep", "مندوب"),

    // **الوظايف الأربعة اللي مينا طلبها ١ يناير ٢٠٢٧** — جنب السلسلة الإدارية مش تحتها.
    STOREKEEPER("storekeeper", "أمين مخزن"),
    CASHIER("cashier", "أمين خزنة"),
    ACCOUNTANT("accountant", "محاسب"),
    AUDITOR("auditor", "مراجع حسابات");

    companion object {
        /** أي قيمة غريبة أو مجهولة = أقل صلاحية (مندوب)، زي `roleOf` في الويب. */
        fun of(value: String?): Role = entries.firstOrNull { it.key == value } ?: REP

        /** الوظايف اللي المالك بيوزّعها — كل حاجة ما عدا المالك نفسه. */
        val assignable: List<Role> = listOf(
            Role.MANAGER, Role.SUPERVISOR, Role.REP,
            Role.STOREKEEPER, Role.CASHIER, Role.ACCOUNTANT, Role.AUDITOR,
        )
    }
}

/** **وظيفة في الفريق**: الثمانية الأساسية أو وظيفة عملها المالك. */
data class RoleInfo(val key: String, val name: String, val builtIn: Boolean, val sort: Int) {
    /** الدور الأساسي لو المفتاح من الثمانية، و`null` لو وظيفة عملها المالك. */
    val role: Role? get() = Role.entries.firstOrNull { it.key == key }
}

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

/** اسم الوظيفة من قايمة `roles`، وإلا اسم الدور الأساسي. */
fun roleName(roles: List<RoleInfo>, roleKey: String): String =
    roles.firstOrNull { it.key == roleKey }?.name ?: Role.of(roleKey).label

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
    // **المحاسب والمراجع** بيشوفوا كل المستندات وأرصدة الشركة (مراجعة)، وما بيغيّروش حاجة.
    val books = role == Role.ACCOUNTANT || role == Role.AUDITOR
    val till = role == Role.CASHIER
    return Capabilities(
        manageTeam = role == Role.OWNER,
        manageCompany = admin,
        seeAllDocuments = admin || books,
        seeRepReports = admin || supervisor || books,
        setTargets = role == Role.OWNER,
        seeCompanyBalances = admin || supervisor || books || till,
    )
}

/**
 * قدرات أي مفتاح دور. **الوظيفة الجديدة بتاخد أقل قدرات (زي مندوب)**: إدارة الفريق والشركة
 * مش بتتفتح بمفتاح دور، و`Role.of` بترجّع مندوب لأي مفتاح مش من السبعة.
 */
fun capabilitiesOf(roleKey: String): Capabilities = capabilities(Role.of(roleKey))

/** سبب رفض اسم وظيفة جديدة، أو `null` لو مقبول — المالك والمدير بس. */
fun newRoleRefusal(actor: Role, name: String, existing: List<RoleInfo>): String? {
    if (!capabilities(actor).manageCompany) return "إضافة وظيفة لصاحب الحساب والمدير بس."
    val clean = name.trim()
    if (clean.isEmpty()) return "اكتب اسم الوظيفة."
    if (existing.any { it.name.trim() == clean }) return "فيه وظيفة بالاسم ده."
    return null
}

/** سبب رفض حذف وظيفة، أو `null` لو مقبول — الأساسية ما بتتشالش، واللي عليها أعضاء كمان. */
fun removeRoleRefusal(actor: Role, role: RoleInfo, membersOnIt: Int): String? {
    if (!capabilities(actor).manageCompany) return "حذف وظيفة لصاحب الحساب والمدير بس."
    if (role.builtIn) return "الوظايف الأساسية ما بتتشالش."
    if (membersOnIt > 0) return "فيه $membersOnIt عضو بالوظيفة دي — غيّر وظيفتهم الأول."
    return null
}

/** تغيير الدور: المالك بس، وما بيلمسش صاحب الحساب، والملكية بتتنقل من زر تاني. */
fun canChangeRole(actor: Role, target: Role, next: Role): Boolean =
    canChangeRoleKey(actor, target.key, next.key, Role.assignable.map { it.key }.toSet())

/**
 * نفس القاعدة بالمفاتيح — عشان الوظايف اللي المالك بيضيفها (مش في الـenum).
 * [knownKeys] = مفاتيح الأدوار اللي في جدول `roles`.
 */
fun canChangeRoleKey(actor: Role, targetKey: String, nextKey: String, knownKeys: Set<String>): Boolean {
    if (actor != Role.OWNER) return false
    if (targetKey == Role.OWNER.key || nextKey == Role.OWNER.key) return false
    return nextKey in knownKeys
}

fun canRemoveMember(actor: Role, isSelf: Boolean): Boolean = actor == Role.OWNER && !isSelf

/** الأفعال اللي بتتاخد على عضو في الفريق. */
enum class TeamAction(val label: String) {
    ADD("إضافة عضو"),
    REMOVE("حذف عضو"),
    SET_ROLE("تغيير دور"),
    LOCK("قفل عضو"),
    // **تعديل الصلاحيات**: صاحب الحساب بس — نفس بوابة `manageTeam`.
    PERMISSIONS("تعديل الصلاحيات"),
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
    if (target == Role.OWNER || next == Role.OWNER) {
        return "الملكية بتتنقل من شاشة المستخدمين ← «نقل الملكية»، مش بتغيير الدور."
    }
    return "الدور المطلوب مش من الأدوار المتاحة."
}

/**
 * **مفاتيح الصلاحيات — ٣٨ مفتاح.**
 *
 * الـ٢١ الأولانيين بنفس الاسم اللي في القاعدة والويب (الصفوف المحفوظة عندهم بتفضل مفهومة)،
 * والباقي جداد في الـnative (١ يناير ٢٠٢٧):
 * - `voucher_edit_delete` · `party_opening_balance`: السند والرصيد الافتتاحي كانوا بيتغيّروا من
 *   غير أي مفتاح خالص.
 * - `invoice_delete` · `voucher_delete`: **قرار مينا** — التعديل والنسخ لصاحب الشغل، والحذف
 *   لوحده. المفتاح القديم `invoice_edit_delete` بقى معناه «تعديل» (نفس صفوفه المحفوظة).
 * - الـ١٣ الباقيين اللي كانوا مش متغطيين: عمل فاتورة · مرتجع بيع · مرتجع شراء · الخزنة ·
 *   الصرف والإيداع · الجرد · التحويل بين المخازن · المخازن · تعديل سعر البيع · العمولات ·
 *   حذف طرف · سجل النشاط · رسائل واتساب.
 */
data class PermissionKey(val key: String, val label: String, val sort: Int)

val PERMISSION_KEYS: List<PermissionKey> = listOf(
    PermissionKey("suppliers", "الموردين", 10),
    PermissionKey("purchase_cost", "أسعار الشراء والتكلفة", 20),
    PermissionKey("profits", "الأرباح", 30),
    PermissionKey("reports", "التقارير", 40),
    PermissionKey("audit", "سجل النشاط", 45),
    PermissionKey("other_reps_invoices", "فواتير المناديب التانيين", 50),
    PermissionKey("party_balances", "أرصدة العملاء", 60),
    PermissionKey("party_opening_balance", "الرصيد الافتتاحي للأطراف", 65),
    PermissionKey("party_delete", "حذف العملاء والموردين", 66),
    PermissionKey("invoice_create", "عمل فاتورة بيع", 68),
    PermissionKey("invoice_edit_delete", "تعديل الفواتير والنسخ", 70),
    PermissionKey("invoice_delete", "حذف الفواتير", 72),
    PermissionKey("sale_returns", "مرتجع بيع", 74),
    PermissionKey("voucher_edit_delete", "تعديل السندات والنسخ", 76),
    PermissionKey("voucher_delete", "حذف السندات", 77),
    PermissionKey("backup", "النسخ الاحتياطي والاستعادة", 80),
    PermissionKey("users", "إدارة المستخدمين", 90),
    PermissionKey("price_lists", "قوائم الأسعار", 100),
    PermissionKey("price_edit", "تعديل أسعار البيع", 105),
    PermissionKey("cheques", "الشيكات", 110),
    PermissionKey("expenses", "المصروفات", 120),
    PermissionKey("commissions", "عمولات المناديب", 125),
    PermissionKey("customers", "العملاء", 130),
    PermissionKey("products", "الأصناف", 140),
    PermissionKey("stock", "المخزون", 150),
    PermissionKey("stock_adjust", "جرد وتعديل المخزون", 155),
    PermissionKey("stock_transfer", "تحويل بين المخازن", 156),
    PermissionKey("warehouses", "المخازن", 157),
    PermissionKey("orders", "الطلبات", 160),
    PermissionKey("visits", "الزيارات", 170),
    PermissionKey("messages", "رسائل واتساب والتذكير", 175),
    PermissionKey("collections", "التحصيلات", 180),
    PermissionKey("cashbox", "الخزنة والعهدة", 185),
    PermissionKey("cashbox_move", "صرف وإيداع في الخزنة", 186),
    PermissionKey("settings", "الإعدادات", 190),
    PermissionKey("activations", "طلبات التفعيل", 200),
    PermissionKey("purchase_invoices", "فواتير الشراء", 210),
    PermissionKey("purchase_returns", "مرتجع شراء", 215),
)

fun permissionLabel(key: String): String = PERMISSION_KEYS.firstOrNull { it.key == key }?.label ?: key

/**
 * **المصفوفة الوحيدة: كل مفتاح والوظايف اللي بيبدأ مفتوح لها.**
 *
 * - المالك دايمًا مسموح — مش في الجدول أصلًا (`permissionDefault` بترجّعه قبل ما تبص هنا).
 * - المدير مكتوب في كل سطر عن قصد: هو نايب المالك افتراضيًا زي النهاردة، والأدوار نفسها مقفولة
 *   عليه في `teamRefusal` — يعني المفتاح بيفتح الشاشة مش الفعل.
 * - **أي مفتاح مش في الجدول = مقفول**: الافتراضي هو الرفض، ومفتاح جديد ما بيتفتحش بالغلط.
 * - الجدول ده هو اللي مينا بيعدّله من شاشة الصلاحيات — الصفوف المحفوظة بتغلب اللي هنا.
 */
private val DEFAULT_OPEN: Map<String, Set<Role>> = mapOf(
    // موردين ومشتريات
    "suppliers" to setOf(Role.MANAGER, Role.STOREKEEPER, Role.ACCOUNTANT, Role.AUDITOR),
    "purchase_cost" to setOf(Role.MANAGER, Role.STOREKEEPER, Role.ACCOUNTANT),
    "purchase_invoices" to setOf(Role.MANAGER, Role.STOREKEEPER),
    "purchase_returns" to setOf(Role.MANAGER, Role.STOREKEEPER),
    // فلوس وأرباح
    "profits" to setOf(Role.MANAGER, Role.ACCOUNTANT, Role.AUDITOR),
    "reports" to setOf(Role.MANAGER, Role.SUPERVISOR, Role.REP, Role.ACCOUNTANT, Role.AUDITOR),
    "audit" to setOf(Role.MANAGER, Role.AUDITOR),
    "commissions" to setOf(Role.MANAGER, Role.ACCOUNTANT),
    // مستندات البيع
    "invoice_create" to setOf(Role.MANAGER, Role.SUPERVISOR, Role.REP),
    "invoice_edit_delete" to setOf(Role.MANAGER, Role.SUPERVISOR, Role.REP),
    "invoice_delete" to setOf(Role.MANAGER),
    "sale_returns" to setOf(Role.MANAGER, Role.SUPERVISOR, Role.REP, Role.STOREKEEPER),
    "other_reps_invoices" to setOf(Role.MANAGER),
    "orders" to setOf(Role.MANAGER, Role.SUPERVISOR, Role.REP),
    "visits" to setOf(Role.MANAGER, Role.SUPERVISOR, Role.REP),
    "messages" to setOf(Role.MANAGER, Role.SUPERVISOR, Role.REP),
    // السندات والتحصيل
    "voucher_edit_delete" to setOf(Role.MANAGER, Role.SUPERVISOR, Role.REP, Role.CASHIER),
    "voucher_delete" to setOf(Role.MANAGER),
    "collections" to setOf(Role.MANAGER, Role.SUPERVISOR, Role.REP, Role.CASHIER),
    // الخزنة والمصروفات والشيكات
    "cashbox" to setOf(Role.MANAGER, Role.CASHIER, Role.ACCOUNTANT, Role.AUDITOR),
    "cashbox_move" to setOf(Role.MANAGER, Role.CASHIER),
    // **المصروفات للمندوب** (قرار مينا ١ يناير): بيسجل مصروف الطريق بصورته — أداة شغله.
    "expenses" to setOf(Role.MANAGER, Role.REP, Role.CASHIER, Role.ACCOUNTANT),
    "cheques" to setOf(Role.MANAGER, Role.CASHIER, Role.ACCOUNTANT),
    // أطراف وأصناف
    "customers" to setOf(Role.MANAGER, Role.SUPERVISOR, Role.REP, Role.CASHIER, Role.ACCOUNTANT, Role.AUDITOR),
    "party_balances" to setOf(Role.MANAGER, Role.SUPERVISOR, Role.CASHIER, Role.ACCOUNTANT, Role.AUDITOR),
    "party_opening_balance" to setOf(Role.MANAGER),
    "party_delete" to setOf(Role.MANAGER),
    "products" to setOf(Role.MANAGER, Role.SUPERVISOR, Role.REP, Role.STOREKEEPER, Role.AUDITOR),
    // **قوائم الأسعار للمندوب** (قرار مينا ١ يناير): بيبيع بالقايمة، وهي أداة شغله.
    "price_lists" to setOf(Role.MANAGER, Role.REP),
    "price_edit" to setOf(Role.MANAGER),
    // مخزون
    "stock" to setOf(Role.MANAGER, Role.SUPERVISOR, Role.REP, Role.STOREKEEPER, Role.ACCOUNTANT, Role.AUDITOR),
    "stock_adjust" to setOf(Role.MANAGER, Role.STOREKEEPER),
    "stock_transfer" to setOf(Role.MANAGER, Role.STOREKEEPER),
    "warehouses" to setOf(Role.MANAGER, Role.STOREKEEPER),
    // إدارة
    "backup" to setOf(Role.MANAGER),
    "users" to setOf(Role.MANAGER),
    "settings" to setOf(Role.MANAGER),
    "activations" to setOf(Role.MANAGER),
)

/**
 * الافتراضي من الجدول — والمالك مسموح قبل أي سؤال.
 *
 * **أي مفتاح دور مش من السبعة = مقفول كله**: الوظيفة اللي المالك بيضيفها ما بتورثش افتراضي
 * المندوب (كانت هتفتح لها الأرباح والحذف بالغلط)، والملك بيحدد اللي عايزه من شاشة الصلاحيات.
 */
fun permissionDefault(roleKey: String, key: String): Boolean {
    if (roleKey == Role.OWNER.key) return true
    val builtIn = Role.entries.firstOrNull { it.key == roleKey } ?: return false
    return builtIn in (DEFAULT_OPEN[key] ?: emptySet<Role>())
}

fun permissionDefault(role: Role, key: String): Boolean = permissionDefault(role.key, key)

/** صفوف الصلاحيات: `role:key` و`userId:key` — زي ما هي في القاعدة. */
data class PermissionRows(
    val roles: Map<String, Boolean> = emptyMap(),
    val users: Map<String, Boolean> = emptyMap(),
)

/**
 * **الشخص بمفتاح وظيفته** (قرار مينا ١ يناير ٢٠٢٧): `roleKey` هو الحقيقة — بيغطي الوظائف
 * الأساسية والوظائف اللي المالك بيعملها. `role` فضل للكود القديم وللقدرات العامة (الفريق/الشركة).
 */
data class Person(val userId: String, val name: String, val role: Role, val roleKey: String = role.key)

/**
 * **السلسلة الإدارية** اللي قاعدة «الأدنى ما ياخدش أكتر من الأعلى» بتمشي عليها.
 * الأربعة الوظيفيين (مخزن · خزنة · محاسب · مراجع) **بره السلسلة** — وظايف جنب مش تحت،
 * فما بيتقفلوش بحاجة اللي فوقهم مفتقدينها (قرار مينا ١ يناير ٢٠٢٧).
 */
private val ROLE_ORDER = listOf(Role.OWNER, Role.MANAGER, Role.SUPERVISOR, Role.REP)

private fun roleAllows(rows: PermissionRows, role: Role, key: String): Boolean {
    if (role == Role.OWNER) return true
    rows.roles["${role.key}:$key"]?.let { return it }
    return permissionDefault(role.key, key)
}

/** دور أدنى ما يملكش حاجة مش عند اللي فوقه — قاعدة ٢٦ ديسمبر، بتتنفّذ عند القراءة. */
private fun blockedFromAbove(rows: PermissionRows, roleKey: String, key: String): Boolean {
    val at = ROLE_ORDER.indexOfFirst { it.key == roleKey }
    // **بره السلسلة** (الوظايف الوظيفية والوظايف الجديدة): مفيش قفل من فوق.
    if (at <= 0) return false
    return ROLE_ORDER.subList(0, at).any { !roleAllows(rows, it, key) }
}

/**
 * **المفتاح ده مقفول على الوظيفة بسبب اللي فوقها في السلسلة؟**
 * الشاشة بتقولها للمالك بالكلام، عشان ما يفتحش مفتاح ويفضل مقفول من غير ما يعرف ليه.
 */
fun blockedByChain(rows: PermissionRows, role: Role, key: String): Boolean = blockedFromAbove(rows, role.key, key)

/** نفس السؤال لأي مفتاح دور — للوظايف اللي مش في الـenum. */
fun blockedByChainKey(rows: PermissionRows, roleKey: String, key: String): Boolean = blockedFromAbove(rows, roleKey, key)

fun allowedFor(rows: PermissionRows, person: Person, key: String?): Boolean {
    if (key == null) return true
    if (person.roleKey == Role.OWNER.key) return true
    rows.users["${person.userId}:$key"]?.let { return it }
    // **وظيفة مخصّصة: تبدأ من صفر** (قرار مينا ١ يناير ٢٠٢٧) — المالك بيفتح اللي هو عايزه،
    // ومفيش وراثة من المندوب. الوظائف الأساسية بتفضل على افتراضياتها زي ما هي.
    if (Role.entries.none { it.key == person.roleKey }) {
        return rows.roles["${person.roleKey}:$key"] ?: false
    }
    if (blockedFromAbove(rows, person.roleKey, key)) return false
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
    // **المحاسب والمراجع (وأي دور بيشوف كل المستندات) مش بيتفلتر**: وظيفتهم يراجعوا دفاتر
    // الشركة كلها. قبل كده الفلتر كان بيمشي على الدور بس، فلو الفلتر اتشغّل كانوا هيتعمّوا عن
    // كل مستند مش بتاعهم — يعني المراجعة تبقى مستحيلة.
    if (role != null && capabilities(role).seeAllDocuments) return RepScope(false, userId)
    return RepScope(true, userId)
}

/**
 * **أدوار المراجعة** (محاسب · مراجع حسابات): بتقرا دفاتر الشركة كلها، ومفتاح
 * `other_reps_invoices` مش بيقفلها — المفتاح ده بيقفل «شغل المناديب» على غير المالك والمدير.
 */
fun isBooksRole(role: Role?): Boolean = role == Role.ACCOUNTANT || role == Role.AUDITOR

/**
 * **وضع الشركة ذات المستخدم الواحد** — فلتر المستندات بيشتغل بشرطين بس (٢ يناير ٢٠٢٧):
 * **الجهاز مربوط بعضو**، و**العضو مش المالك**.
 *
 * مفيش شرط على عدد الأعضاء: صاحب الحساب مش صف في `members`، فشركة فيها المالك ومندوب واحد
 * عددها ١ — والشرط الزيادة كان بيخلّي الفلتر مقفول والمندوب يشوف مستندات المالك، وده العيب
 * نفسه اللي بنقفله. وجهاز مش مربوط بعضو ما ينفعش يتفلتر أصلًا (مفيش هوية).
 */
/**
 * **رتبة الدور** — للمقارنة عند ربط الجهاز بعضو (٢ يناير ٢٠٢٧). الوظايف الوظيفية (مخزن · خزنة ·
 * محاسب · مراجع) والوظايف اللي المالك بيعملها رتبتها ١ زي المندوب: مش «تحت» حد، ومش «فوق» حد.
 */
fun roleRank(role: Role): Int = when (role) {
    Role.OWNER -> 4
    Role.MANAGER -> 3
    Role.SUPERVISOR -> 2
    else -> 1
}

/**
 * **الربط بينزّل الدور ومش بيرقّيه** (عيب ٤٥): جهاز المالك اللي يجرّب كود مندوب كان بيبقى مندوب
 * من غير رقم سري، وبعدها مفيش طريق للرجوع (بطاقة الدور وبطاقة الفصل مقفولين على غير المالك،
 * والفلتر يخفي الفواتير). فالنزول محتاج **رقم صاحب الحساب**؛ والترقية (مندوب → مدير/مالك) لأ،
 * لأن صاحب الحساب هو اللي عمل الكود.
 */
fun adoptNeedsOwnerPin(current: Role, next: Role): Boolean = roleRank(next) < roleRank(current)

fun singleUserMode(myRoleKey: String?): Boolean =
    myRoleKey == null || myRoleKey == Role.OWNER.key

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

/**
 * **الأفعال اللي بتتاخد على مستند** وبوابتها من مفاتيح الصلاحيات.
 *
 * قبل كده الحذف هو الوحيد اللي كان بيقرا مفتاحه (`StoreInfo.canDelete`)؛ التعديل والنسخ وتعديل
 * السند وحذفه والرصيد الافتتاحي كانوا بلا أي بوابة — أي دور كان يقدر يعملهم. دلوقتي كل فعل ليه
 * مفتاحه، والشاشة بتسأل هنا بدل ما تقرر بنفسها.
 *
 * **التعديل والحذف مفتاحين مختلفين** (قرار مينا ١ يناير ٢٠٢٧): المندوب يصلّح غلطه في شغله،
 * وما يمسحش. النسخ بيمشي مع التعديل لأنه بيفتح نسخة جديدة من مستند شايفه أصلًا.
 */
enum class DocAction(val label: String, val key: String) {
    INVOICE_EDIT("تعديل الفاتورة", "invoice_edit_delete"),
    INVOICE_DELETE("حذف الفاتورة", "invoice_delete"),
    INVOICE_COPY("نسخ الفاتورة", "invoice_edit_delete"),
    VOUCHER_EDIT("تعديل السند", "voucher_edit_delete"),
    VOUCHER_DELETE("حذف السند", "voucher_delete"),
    PARTY_OPENING("الرصيد الافتتاحي", "party_opening_balance"),
}

/**
 * سبب رفض شاشة كاملة بمفتاحها (إعدادات · نسخة احتياطية · فريق) — نفس الكلام على كل شاشة.
 * الشاشات اللي مالهاش `DocAction` بتسأل من هنا.
 */
fun permissionRefusal(rows: PermissionRows, person: Person, key: String): String? {
    if (allowedFor(rows, person, key)) return null
    return "${permissionLabel(key)} مقفول على دور ${person.role.label} — صاحب الحساب يفتحه من شاشة الصلاحيات."
}

/** سبب الرفض بالعربي، أو `null` لو مسموح — الشاشة بتقول السبب بدل ما الزرار يختفي بلا كلام. */
fun docRefusal(rows: PermissionRows, person: Person, action: DocAction): String? {
    if (allowedFor(rows, person, action.key)) return null
    return "${action.label} مقفول على دور ${person.role.label} — صاحب الحساب يفتحه من شاشة الصلاحيات."
}

/**
 * **المستند ده بيتعرض للمستخدم الحالي؟**
 *
 * - المالك والمدير والمشرف في وضع المستخدم الواحد: مفيش فلتر (زي `currentRepScope`).
 * - الفلتر بيشتغل لما يبقى فيه فريق — وساعتها **لازم نعرف مين إحنا**. من غير هوية على الجهاز
 *   ما بنخبيش حاجة: `invoices.rep_id` هو **مندوب العمولة** على المستند، مش اللي كتبه، والفواتير
 *   المستوردة كلها بلا مندوب — فالفلتر الأعمى كان هيخبّي على المندوب شغله هو نفسه.
 * - صف بلا منشئ بيتعرض لحد ما عمود المنشئ يتضاف (شغل `BackupStore`، مش هنا).
 *
 * [rowVisibleToRep] هي قاعدة الويب الأصلية (الصف بلا مالك = مخفي)؛ دي نسخة الجهاز اللي
 * بتحمي المندوب من إنه يخسر شغله لحد ما الهوية والعمود يبقوا موجودين.
 */
fun docVisibleToRep(ownerId: String?, scope: RepScope, me: String?): Boolean {
    if (!scope.filtering) return true
    if (me.isNullOrBlank()) return true
    if (ownerId.isNullOrBlank()) return true
    return ownerId == me
}
