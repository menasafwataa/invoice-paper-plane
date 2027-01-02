package com.almandoub.nativeapp

import android.content.Context

/**
 * اسم المحل وتليفونه: محفوظين **بره قاعدة البيانات** (SharedPreferences) عشان ما يتمسحوش
 * لما شكل القاعدة يتغيّر، وبيتكتبوا على كل فاتورة وسند.
 */
object StoreInfo {
    private const val PREFS = "almandoub-native-prefs"
    private const val KEY_NAME = "store_name"
    private const val KEY_PHONE = "store_phone"
    private const val KEY_FIRST_OPEN = "first_open_done"
    private const val KEY_LAST_SCREEN = "last_screen"

    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun name(ctx: Context): String = prefs(ctx).getString(KEY_NAME, "") ?: ""

    fun phone(ctx: Context): String = prefs(ctx).getString(KEY_PHONE, "") ?: ""

    /**
     * **آخر شاشة كان فيها** (١ يناير ٢٠٢٧): البرنامج بيفتح عليها على طول بدل ما يبدأ من الأول.
     * محفوظة في تفضيلات الجهاز — قراءة واحدة سريعة، مفيش قاعدة ولا نت.
     */
    fun lastScreen(ctx: Context): String = prefs(ctx).getString(KEY_LAST_SCREEN, "") ?: ""

    fun setLastScreen(ctx: Context, screen: String) {
        try {
            prefs(ctx).edit().putString(KEY_LAST_SCREEN, screen).apply()
        } catch (ignored: Throwable) {
        }
    }

    fun firstOpenDone(ctx: Context): Boolean = prefs(ctx).getBoolean(KEY_FIRST_OPEN, false)

    /**
     * **رمز العملة**: جدول `settings` في القاعدة هو المصدر، ودي نسخة على الجهاز عشان
     * الاستيراد والاستعادة بيبدّلوا ملف القاعدة كله — من غيرها الإعداد بيرجع للافتراضي.
     */
    fun currency(ctx: Context): String = prefs(ctx).getString("currency_symbol", "") ?: ""

    fun setCurrency(ctx: Context, symbol: String) {
        prefs(ctx).edit().putString("currency_symbol", symbol.trim()).apply()
    }

    /** الدور والنسخة المدفوعة برضه بره القاعدة، عشان ما يتمسحوش مع تغيير شكلها. */
    /** **الحذف للمالك والمدير بس** — المشرف والمندوب ما يمسحوش مستندات. */
    fun canDelete(ctx: android.content.Context): Boolean = can(ctx, "invoice_edit_delete")

    /** الدور الحالي كـ`Role` (أي قيمة غريبة = مندوب، زي الويب). */
    /**
     * **دور الجهاز الحقيقي** (٢ يناير ٢٠٢٧): العضو المربوط هو الحقيقة، وتفضيل الجهاز بديل.
     *
     * قبل كده كانت بتقرا التفضيل بس. والجهاز المربوط بعضو بوظيفة مخصّصة (أو مربوط من شاشة
     * «مين ماسك الجهاز ده؟» اللي مش بتغيّر التفضيل) كان `roleOf` بيرجّع **مالك**، فكل بوابة
     * بتسأل `capabilities(roleOf(...))` كانت بتفتح له شاشات المالك. ده كان بيفتح شاشة الصلاحيات
     * لعضو مخصّص (ثغرة حقيقية مش عيب تست).
     */
    fun roleOf(ctx: Context): Role = Role.of(roleKeyNow(ctx))

    /** مفتاح الدور الحالي: العضو المربوط (من القاعدة) وإلا تفضيل الجهاز. */
    private fun roleKeyNow(ctx: Context): String {
        val me = deviceMemberId(ctx) ?: return role(ctx)
        // الكاش المحسوب لنفس العضو — من غير استعلام زيادة في كل نداء.
        permCache?.let { if (it.memberId == me) return it.person.roleKey }
        val store = try { AndroidDb.peek() } catch (e: Throwable) { null } ?: return role(ctx)
        val member = try {
            store.members().firstOrNull { it.id == me }
        } catch (e: Throwable) {
            null
        } ?: return role(ctx)
        return member.roleKey
    }

    /**
     * **صلاحية واحدة بالسؤال**: الصفوف (role/user) لسه مش موجودة على الجهاز — الجهاز دلوقتي
     * مستخدم واحد — فالحكم بالافتراضي بتاع الدور، وده نفسه اللي في الويب.
     */
    /**
     * **بوابة شاشة**: لو وظيفة الجهاز مش مسموح لها بالمفتاح ده، بتظهر رسالة والشاشة بتقفل.
     * بترجّع `true` لما تقفل — فالسطر اللي بعدها `return` عشان ما نكملش بناء الشاشة.
     */
    fun blocked(activity: android.app.Activity, key: String, label: String): Boolean {
        if (can(activity, key)) return false
        android.widget.Toast.makeText(activity, "مش مسموح لك بـ$label", android.widget.Toast.LENGTH_SHORT).show()
        activity.finish()
        return true
    }

    /**
     * **الهوية والصفوف من مكان واحد** — `can` والرفض (`refusalFor` · `refusalForPermission`)
     * لازم يمشوا على نفس المسار بالظبط، وإلا الشاشة تفتح والقاعدة تقول مقفول (أو العكس).
     *
     * - **الصفوف من القاعدة مش فاضية**: أي تخصيص بيعمله المالك بالاسم لازم يتنفّذ. لو القاعدة
     *   لسه ما فتحتش، بنرجع للافتراضي بدل ما نفتحها على الـmain thread.
     * - **الهوية الحقيقية**: التخصيص بالاسم بيتحسب على معرّف العضو اللي ماسك الجهاز — قبل كده
     *   كان `"local"`، و`user:<id>:<key>` عمره ما طابق حد.
     * - **وظيفة العضو هي الحاكمة لما الجهاز مربوط**: الوظيفة اللي المالك بيعملها مالهاش `Role`
     *   في الـenum، فالحكم لازم يمشي على مفتاحها (`roleKey`) مش على `Role.of`.
     */
    private fun identity(ctx: Context): Pair<PermissionRows, Person> {
        val store = try { AndroidDb.peek() } catch (e: Throwable) { null }
        val me = deviceMemberId(ctx)
        val fallbackRole = roleOf(ctx).key
        val stamp: String = try { store?.permissionStamp() } catch (e: Throwable) { "0" } ?: "0"
        val hit = permCache
        if (hit != null && hit.store === store && hit.memberId == me && hit.roleKey == fallbackRole && hit.stamp == stamp) {
            return hit.rows to hit.person
        }
        val rows = try { store?.permissionRows() } catch (e: Throwable) { null } ?: PermissionRows()
        if (me != null) syncStoreUser(store, me)
        val member = if (me != null) {
            try { store?.members()?.firstOrNull { it.id == me } } catch (e: Throwable) { null }
        } else null
        // **`String` صريح**: `roleOf().key` ممكن يرجع `String?`، و`Person` بيطلب `String`.
        val roleKey: String = member?.roleKey ?: fallbackRole ?: Role.OWNER.key ?: "owner"
        val person = Person(me ?: "local", "local", Role.of(roleKey), roleKey)
        permCache = PermCache(store, me, fallbackRole ?: "owner", stamp, rows, person)
        return rows to person
    }

    /**
     * **المحاسب والمراجع** (شغل الدفاتر): التصدير الكامل مسموح لهم — شغلهم التقارير
     * (قرار ٢ يناير ٢٠٢٧ · مراجعة ٨٦).
     */
    fun isBooks(ctx: Context): Boolean {
        val (_, person) = identity(ctx)
        return isBooksRole(person.role)
    }

    /**
     * **تصدير Excel**: النسخة الاحتياطية (مالك · مدير) **أو** وظيفة محاسب/مراجع.
     * المشرف والمندوب: يعرضوا التقارير على الشاشة، بس ما يطلّعوش دفتر الشركة في ملف.
     */
    fun canExportExcel(ctx: Context): Boolean = can(ctx, "backup") || isBooks(ctx)

    fun can(ctx: Context, key: String): Boolean {
        val (rows, person) = identity(ctx)
        return allowedFor(rows, person, key)
    }

    /**
     * **معرّف العضو اللي ماسك الجهاز** — بيتحفظ على الجهاز، وهو اللي بيخلي:
     * التخصيص بالاسم يشتغل (`Person.userId`)، وفلتر المستندات يعرف شغل مين، و`created_by`
     * يتختم على كل مستند جديد.
     */
    fun deviceMemberId(ctx: Context): String? =
        prefs(ctx).getString("member_id", "")?.trim()?.takeIf { it.isNotBlank() }

    fun setDeviceMemberId(ctx: Context, memberId: String) {
        val clean = memberId.trim()
        prefs(ctx).edit().putString("member_id", clean).apply()
        // العضو اتغيّر ⇒ الكاش المحسوب على العضو القديم بقى قدام.
        permCache = null
        syncStoreUser(try { AndroidDb.peek() } catch (e: Throwable) { null }, clean)
        // **نطاق القاعدة المفتوحة** (٢ يناير ٢٠٢٧): الربط بيغيّر مين يشوف إيه، والقاعدة بتقرا
        // النطاق مرة واحدة وقت الفتح. من غير السطر ده، عضو مندوب بيتربط من شاشة الفريق
        // (`TeamActivity`) بيفضل شايف **كل مستندات الشركة** في نفس الجلسة لحد ما البرنامج يتقفل.
        syncRepScope(ctx)
    }

    /**
     * **ربط الجهاز بعضو بكود الدخول** (١ يناير ٢٠٢٧) — الكود هو الإثبات، فالدور بيتكتب من غير
     * رقم سري. مفيش تصعيد من هنا: الكود بيجيب الدور اللي صاحب الحساب حدده، وتغيير الدور العادي
     * لسه محتاج الرقم السري.
     *
     * **ما بيلمسش القاعدة**: الربط تفضيلات على الجهاز بس — بيانات الجهاز اللي كان فيه ما بتتمسحش،
     * وفلتر المستندات هو اللي يخبّي شغل غيره.
     */
    /** الربط محتاج رقم صاحب الحساب (النزول من دور أعلى) — الشاشة بتسأل عنه وتعيد النداء. */
    const val PIN_REQUIRED = "owner-pin-required"

    fun adoptMember(ctx: Context, memberId: String, roleKey: String, ownerPin: String? = null): String? {
        val clean = memberId.trim()
        if (clean.isEmpty()) return "العضو مش معروف."
        // **الربط بينزّل الدور ومش بيرقّيه** (عيب ٤٥): جهاز المالك اللي يجرّب كود مندوب كان بيبقى
        // مندوب بلا رقم سري، وبعدها مفيش طريق للرجوع — الفواتير تختفي من قدامه.
        if (adoptNeedsOwnerPin(roleOf(ctx), Role.of(roleKey))) {
            val ok = !ownerPin.isNullOrBlank() && hasRolePin(ctx) && checkRolePin(ctx, ownerPin!!)
            if (!ok) return PIN_REQUIRED
        }
        // **مفتاح الوظيفة زي ما هو** (٢ يناير ٢٠٢٧): الوظيفة اللي المالك بيعملها مالهاش `Role` في
        // الـenum، فكانت بتتكتب «مندوب» على الجهاز. الصلاحيات كانت صح (بتتقرا من `members.roleKey`)
        // بس تفضيلات الجهاز كانت بتقول مندوب — ولو الربط اتفك أو العضو اتشال، الجهاز ينزل مندوب
        // بصمت. بنكتب المفتاح اللي في جدول `roles` زي ما هو.
        val role = Role.of(roleKey)
        val kept = keptRoleKey(roleKey) ?: role.key
        if (!SecureStore.put(ctx, "role", kept)) {
            prefs(ctx).edit().putString("role", kept).apply()
        }
        // **كاش الدور لازم يتفضّى قبل `syncRepScope`**: `roleOf` كانت بترجّع الدور القديم
        // فالنطاق بيتحسب على OWNER والقاعدة المفتوحة تفضل مش بتفلتر (عيب ٥٤ من ناحية تانية).
        invalidateRole()
        setDeviceMemberId(ctx, clean)
        // **النطاق في القاعدة المفتوحة كمان** (عيب ٥٤): القاعدة بتقراه مرة واحدة وقت الفتح،
        // فجهاز اتحوّل لعضو كان بيفضل بنطاقه القديم لحد ما التطبيق يتقفل.
        syncRepScope(ctx)
        return null
    }

    /** مفتاح الوظيفة كما هو في جدول `roles` (الوظائف اللي المالك بيعملها كمان)، أو `null`. */
    @androidx.annotation.VisibleForTesting
    internal fun keptRoleKey(roleKey: String): String? {
        val clean = roleKey.trim()
        if (clean.isEmpty()) return null
        val store = try { AndroidDb.peek() } catch (e: Throwable) { null } ?: return null
        return try {
            if (store.roles().any { it.key == clean }) clean else null
        } catch (e: Throwable) {
            null
        }
    }

    /**
     * **رجوع الجهاز لصاحب الحساب** (٢ يناير ٢٠٢٧): اللي معاه رقم صاحب الحساب بيثبت إنه صاحب
     * الحساب، فالجهاز بيرجع مالك مش بس «مش مربوط». من غير كده، «افصل الجهاز» على جهاز مندوب
     * كان بيسيبه مندوب بلا مالك — نفس الفخّ اللي عيب ٤٥ بيقفله.
     */
    fun exitToOwner(ctx: Context) {
        if (!SecureStore.put(ctx, "role", Role.OWNER.key)) {
            prefs(ctx).edit().putString("role", Role.OWNER.key).apply()
        }
        invalidateRole()
        clearDeviceMemberId(ctx)
        syncRepScope(ctx)
    }

    /** **نطاق المندوب على القاعدة المفتوحة** — بيتنادى بعد أي تغيير دور. */
    internal fun syncRepScope(ctx: Context) {
        try {
            AndroidDb.peek()?.repScope = repScope(ctx)
        } catch (ignored: Throwable) {
        }
    }

    fun clearDeviceMemberId(ctx: Context) {
        prefs(ctx).edit().remove("member_id").apply()
        syncStoreUser(try { AndroidDb.peek() } catch (e: Throwable) { null }, null)
        // **ونفس الحاجة في الفصل** (٢ يناير ٢٠٢٧): الجهاز اللي بيتفصل لازم فلتره يتفتح في نفس
        // الجلسة كمان — مش بعد إعادة تشغيل.
        syncRepScope(ctx)
    }

    /** **`currentUserId` بيتحط من هنا** — قبل كده ما كانش بيتحط في أي مكان، فـ`created_by` فاضي. */
    private fun syncStoreUser(store: BackupStore?, memberId: String?) {
        if (store == null) return
        try {
            store.currentUserId = memberId
        } catch (ignored: Throwable) {
        }
    }

    /** **تعديل ونسخ الفاتورة** — الحذف مفتاح تاني (تحت). */
    fun canEditInvoice(ctx: Context): Boolean = can(ctx, DocAction.INVOICE_EDIT.key)

    /** **حذف الفاتورة** — لوحده: بيمسح معاه فلوس ومخزون. */
    fun canDeleteInvoice(ctx: Context): Boolean = can(ctx, DocAction.INVOICE_DELETE.key)

    /** **تعديل السند** — مفتاح لوحده، عشان السند بيحرّك رصيد الطرف بالظبط زي الفاتورة. */
    fun canEditVoucher(ctx: Context): Boolean = can(ctx, DocAction.VOUCHER_EDIT.key)

    /** **حذف السند** — لوحده، زي حذف الفاتورة. */
    fun canDeleteVoucher(ctx: Context): Boolean = can(ctx, DocAction.VOUCHER_DELETE.key)

    /** **الرصيد الافتتاحي** — مالك ومدير بس، ومن غير فاتورة ولا سند. */
    fun canEditOpeningBalance(ctx: Context): Boolean = can(ctx, DocAction.PARTY_OPENING.key)

    /** سبب الرفض بنفس الجملة على كل شاشة، أو `null` لو مسموح. */
    fun refusalFor(ctx: Context, action: DocAction): String? {
        val (rows, person) = identity(ctx)
        return docRefusal(rows, person, action)
    }

    /** سبب رفض شاشة كاملة بمفتاحها (إعدادات · نسخة احتياطية · فريق). */
    fun refusalForPermission(ctx: Context, key: String): String? {
        val (rows, person) = identity(ctx)
        return permissionRefusal(rows, person, key)
    }

    /**
     * **المستند ده بيتعرض للمستخدم الحالي؟** — النطاق والهوية من مكان واحد.
     * المندوب بيشوف مستنداته هو بس، والمالك والمدير بيشوفوا الكل (والفلتر مقفول في وضع
     * المستخدم الواحد). القاعدة كلها في `docVisibleToRep`.
     */
    fun canSee(ctx: Context, ownerId: String?): Boolean =
        docVisibleToRep(ownerId, repScope(ctx), deviceMemberId(ctx))

    /**
     * **وضع الشركة ذات المستخدم الواحد** — نفس `isLocalOnly()` في الويب: مفيش فريق، فمفيش
     * «شغل حد تاني» يتخبى.
     *
     * **فلتر المستندات بيشتغل بشرطين بس** (٢ يناير ٢٠٢٧): الجهاز **مربوط بعضو**، والعضو **مش
     * المالك**. قبل كده كان تفضيل `local_only` بافتراضي `true` و**مالوش ولا نداء في المشروع**،
     * فالفلتر كان مقفول على طول: المندوب بيشوف مستندات كل الناس، و`canSee` بترجّع `true` دايمًا.
     *
     * ولو القاعدة لسه ما فتحتش ([AndroidDb.peek] بيرجّع `null`) أو العضو مش موجود، بنرجع `true`
     * — **ما بنخبّيش حاجة على شكّ**: جهاز المالك ما يتقفلش عليه حاجة في برنامجه.
     */
    fun isLocalOnly(ctx: Context, store: BackupStore? = null): Boolean {
        val me = deviceMemberId(ctx) ?: return true
        val s = store ?: try { AndroidDb.peek() } catch (e: Throwable) { null } ?: return true
        val mine = try { s.members().firstOrNull { it.id == me } } catch (e: Throwable) { null }
        return singleUserMode(mine?.roleKey)
    }

    /**
     * **حالة العضوية على الجهاز** (٢ يناير ٢٠٢٧): الجهاز مربوط بعضو، والعضو موجود، ومقفول ولا لأ.
     *
     * القرار النقي في [memberStateOf]، والقراءة من القاعدة هنا. **لو القاعدة ما فتحتش أو القراءة
     * فشلت بنرجع [MemberState.NOT_LINKED]** — ما بنقفلش البرنامج على شكّ؛ الشاشات التانية هتورّي
     * خطأ القاعدة زي ما هي.
     */
    fun memberState(ctx: Context, store: BackupStore? = null): MemberState {
        val me = deviceMemberId(ctx)
        if (me.isNullOrBlank()) return memberStateOf(null, false, false)
        val s = store ?: try { AndroidDb.peek() } catch (e: Throwable) { null } ?: return MemberState.NOT_LINKED
        val member = try {
            s.members().firstOrNull { it.id == me }
        } catch (e: Throwable) {
            return MemberState.NOT_LINKED
        }
        return memberStateOf(me, member != null, member?.locked == true)
    }

    /**
     * نطاق المستندات للدور الحالي — بيقفل الفلتر في وضع المستخدم الواحد زي الويب بالحرف.
     *
     * [store] بيتنادى من [AndroidDb] وقت الفتح (القاعدة لسه مش متسجلة في `peek`)، فبنقرا الأعضاء
     * من نفس المقبض اللي بيتفتح.
     */
    fun repScope(ctx: Context, store: BackupStore? = null): RepScope {
        val base = currentRepScope(roleOf(ctx), deviceMemberId(ctx), isLocalOnly(ctx, store))
        // **`other_reps_invoices`**: مقفول ⇒ فلتر بالمندوب على كل الاستعلامات، حتى لو الدور مدير.
        // قبل كده الفلتر كان مربوط بالدور بس، فالمفتاح كان معروض ومش بيمنع حاجة.
        // **المالك وأدوار المراجعة بره المفتاح ده**: المحاسب والمراجع وظيفتهم يبصّوا على الدفاتر
        // كلها، وقفل المفتاح عليهم بيخلّي المراجعة مستحيلة.
        val me = deviceMemberId(ctx)
        val role = roleOf(ctx)
        if (me != null && role != Role.OWNER && !isBooksRole(role) && !can(ctx, "other_reps_invoices")) {
            return RepScope(true, me)
        }
        return base
    }

    /**
     * **كاش الدور في الذاكرة** (`D11`، ١ يناير ٢٠٢٧).
     *
     * المشكلة اللي بيقفلها: `role()` كان بينادي `SecureStore.migrate` كل مرة، و`can()` بتنادي
     * `roleOf()` — يعني **كل فحص صلاحية في كل شاشة** كان بيفتح الـAndroid Keystore على الخيط
     * الرئيسي، وكمان كل دوسة على ميزة مدفوعة (عبر `PaidGate`). على تليفون ضعيف ده تعليق محسوس.
     *
     * دلوقتي: الدور بيتقرا **مرة واحدة** (وقت التهيئة على خيط خلفي في [AlmandoubApp])، وبعد كده
     * كل النداءات من الذاكرة. الكاش بيتفضّى عند تغيير الدور أو استرداد الملكية.
     */
    /** **الشركة النشطة** — تفضيل جهاز، مش جزء من القاعدة ولا من النسخة (قرار مينا ١ يناير ٢٠٢٧). */
    fun companyId(ctx: Context): String = prefs(ctx).getString("company_id", null) ?: "main"

    fun setCompanyId(ctx: Context, id: String) {
        prefs(ctx).edit().putString("company_id", id).apply()
    }

    @Volatile
    private var roleCache: String? = null

    /**
     * **كاش الصلاحيات** (٢ يناير ٢٠٢٧): `can()` كانت بتنادي `permissionRows()` و`members()` من
     * القاعدة **في كل نداء**. الرئيسية بتسأل ٣ مرات لكل بلاطة (٢٩ بلاطة = ٨٧ قراءة) على خيط
     * الواجهة في كل بناء للشاشة. دلوقتي القراءة مرة واحدة، و`can()` بعدها من الذاكرة.
     *
     * الكاش بيتشال في تلات حالات بس: الدور يتغيّر (`invalidateRole`)، العضو اللي ماسك الجهاز
     * يتغيّر (`setDeviceMemberId`)، أو القاعدة نفسها تتبدّل (استعادة/استيراد بيعمل `store` جديد
     * — والكاش ماسك مرجع الـstore فبيتمسح لوحده).
     */
    private class PermCache(
        val store: BackupStore?,
        val memberId: String?,
        val roleKey: String,
        /** **ختم الصلاحيات** وقت بناء الكاش — أي كتابة صلاحية بتغيّره فالبيانات القديمة بتترمي. */
        val stamp: String,
        val rows: PermissionRows,
        val person: Person,
    )

    @Volatile
    private var permCache: PermCache? = null

    /** خيط قراءة الدور — النداء الأول بس بيوصله. */
    private val roleThread: java.util.concurrent.ExecutorService =
        java.util.concurrent.Executors.newSingleThreadExecutor { r ->
            Thread(r, "almandoub-role").apply { isDaemon = true }
        }

    private const val ROLE_TIMEOUT_SECONDS = 3L

    /** آخر قراءة عدّت المهلة — الشاشة اللي بعدها هتقرا تاني بدل ما تفضل على قيمة ناقصة. */
    @Volatile
    internal var lastRoleTimedOut: Boolean = false
        private set

    /** للتست: اسم الخيط اللي قرا الدور آخر مرة. */
    @androidx.annotation.VisibleForTesting
    @Volatile
    internal var lastRoleThread: String? = null

    private fun readRole(ctx: Context): String = try {
        SecureStore.migrate(ctx, "role") ?: "owner"
    } catch (e: Throwable) {
        // الـKeystore مش متاح: القيمة القديمة زي ما هي — ما بنقفلش البرنامج.
        "owner"
    }

    /**
     * **الدور** — من الكاش. أول نداء بس بيلمس الـKeystore، ولو الطلب جاي من الخيط الرئيسي
     * بيحصل على خيط خلفي بمهلة (٣ ثواني). لو عدّت المهلة، الحكم بيبقى **أقل صلاحية**
     * (`rep`) ومن غير كاش، عشان ما نديش صلاحيات مالك بالغلط.
     */
    fun role(ctx: Context): String {
        roleCache?.let { return it }
        val onMain = try {
            android.os.Looper.myLooper() != null &&
                android.os.Looper.myLooper() == android.os.Looper.getMainLooper()
        } catch (e: Throwable) {
            false
        }
        if (!onMain) {
            val value = readRole(ctx)
            roleCache = value
            return value
        }
        val future = roleThread.submit(java.util.concurrent.Callable {
            lastRoleThread = Thread.currentThread().name
            readRole(ctx)
        })
        return try {
            val value = future.get(ROLE_TIMEOUT_SECONDS, java.util.concurrent.TimeUnit.SECONDS)
            lastRoleTimedOut = false
            roleCache = value
            value
        } catch (e: java.util.concurrent.TimeoutException) {
            future.cancel(true)
            lastRoleTimedOut = true
            Role.REP.key
        } catch (e: Throwable) {
            lastRoleTimedOut = true
            Role.REP.key
        }
    }

    /** **تهيئة**: بيقرا الدور مرة واحدة على الخيط اللي بيتنادى منه (بيفتح البرنامج أسرع). */
    fun warmRole(ctx: Context) {
        role(ctx)
    }

    /** يفضّى الكاش — بيتنادى عند أي تغيير في الدور. */
    fun invalidateRole() {
        roleCache = null
        // الدور بيتغيّر ⇒ صفوف الصلاحيات والشخص المحسوبين منه بقوا قدام.
        permCache = null
    }

    /**
     * **تغيير دور الجهاز — البوابة الوحيدة**.
     *
     * الدور بيفتح الأرباح والأرصدة والإدارة، فمش بيتغيّر بدوسة: [RoleSwitch] هي اللي بتقرر
     * (صاحب الحساب بس + رقم سري صح)، والدور ما بيتكتبش غير لما القرار يسمح.
     * بترجّع سبب الرفض، أو `null` لو اتغيّر.
     */
    fun changeRole(ctx: Context, next: Role, pin: String): String? {
        val actor = roleOf(ctx)
        val pinSet = hasRolePin(ctx)
        val pinOk = pinSet && checkRolePin(ctx, pin)
        // **قفل المحاولات**: بعد ٥ أرقام غلط، الرسالة بتقول استنى قد إيه بدل «الرقم غلط».
        if (!pinOk) PinGuard.message(ctx)?.let { return it }
        val decision = RoleSwitch.change(actor, next, pinSet, pinOk)
        if (decision.denied) return decision.reason
        // الدور بيتكتب مشفّر. لو التشفير مش متاح على الجهاز، بنكتبه زي الأول (والبرنامج بيفضل شغال).
        if (!SecureStore.put(ctx, "role", next.key)) {
            prefs(ctx).edit().putString("role", next.key).apply()
        }
        invalidateRole()
        // **النطاق يتحدّث فورًا** (عيب ٥٤): من غير السطر ده، جهاز اتحوّل من مندوب لصاحب
        // حساب كان لسه بيفلتر بمندوب قديم (أرقام ناقصة)، والعكس: داخل كمندوب بيفضل شايف كل حاجة.
        syncRepScope(ctx)
        return null
    }

    /**
     * **استرداد الملكية لمرة واحدة** (قرار مينا): جهاز عليه ترخيص موقّع سليم ومفيش رقم سري
     * ودوره مش مالك يبقى يبقى مالك، عشان صاحب الحساب الدافع ما يقفلش على نفسه.
     * بيحصل **مرة واحدة**، والتاريخ بيتسجل في `owner_recovery_at`.
     */
    fun applyOwnershipRecovery(ctx: Context) {
        if (!ownerRecoveryAt(ctx).isNullOrBlank()) return
        val due = Entitlements.ownershipRecoveryDue(
            entitlement = LicenseStore.status(ctx),
            role = roleOf(ctx),
            pinSet = hasRolePin(ctx),
            alreadyDone = false,
        )
        if (!due) return
        if (!SecureStore.put(ctx, "role", Role.OWNER.key)) {
            prefs(ctx).edit().putString("role", Role.OWNER.key).apply()
        }
        invalidateRole()
        // **الجهاز بقى جهاز المالك** (٢ يناير ٢٠٢٧): مفيش عضو يربطه — ولو سيبنا الربط، بوابة
        // العضوية بتقفل عليه برنامجه (عضو مش موجود في `members`)، وده أسوأ من العيب نفسه.
        clearDeviceMemberId(ctx)
        // **النطاق في القاعدة المفتوحة كمان** (نفس عيب ٥٤): القاعدة بتقرا النطاق مرة واحدة وقت
        // الفتح، فجهاز اترقّى لمالك كان لسه بيفلتر بنطاق مندوب — أرقام ناقصة لمستخدم بقى مالك.
        syncRepScope(ctx)
        prefs(ctx).edit().putString("owner_recovery_at", LicenseStore.today(ctx)).apply()
    }

    /** تاريخ استرداد الملكية (لو حصل) — بيتعرض في شاشة الفريق للسجل. */
    fun ownerRecoveryAt(ctx: Context): String? =
        prefs(ctx).getString("owner_recovery_at", "")?.takeIf { it.isNotBlank() }

    // ——— الرقم السري لصاحب الحساب: مُهشَّر بملح، ما بيتخزنش نص ———

    fun hasRolePin(ctx: Context): Boolean = !prefs(ctx).getString("role_pin_hash", "").isNullOrBlank()

    /** يحفظ رقم سري جديد. بترجّع سبب الرفض لو الرقم ضعيف. */
    fun setRolePin(ctx: Context, pin: String): String? {
        // **الرقم السري بيتعمل من صاحب الحساب بس**: لو الدور مش مالك، مفيش إنشاء — عشان مندوب
        // فتح البرنامج الأول ما يبقاش هو المالك بالرقم السري.
        if (roleOf(ctx) != Role.OWNER) {
            return "الرقم السري بيتعمل من صاحب الحساب بس — دورك الحالي: ${roleOf(ctx).label}."
        }
        RoleSwitch.pinProblem(pin)?.let { return it }
        val salt = RoleSwitch.newSalt()
        prefs(ctx).edit()
            .putString("role_pin_salt", salt)
            .putString("role_pin_hash", RoleSwitch.hash(pin, salt))
            .apply()
        PinGuard.reset(ctx)
        return null
    }

    fun checkRolePin(ctx: Context, pin: String): Boolean {
        // **قفل تصاعدي بعد المحاولات الغلط** (١ يناير ٢٠٢٧): ٤ أرقام بتتجرب في ثواني، والعدّاد
        // هو اللي بيمنع مندوب ماسك التليفون إنه يبقى «مالك» ويشوف الأرباح.
        if (PinGuard.isLocked(ctx)) return false
        val p = prefs(ctx)
        val salt = p.getString("role_pin_salt", "") ?: ""
        val hash = p.getString("role_pin_hash", "") ?: ""
        if (salt.isBlank() || hash.isBlank()) return false
        val ok = RoleSwitch.matches(pin, salt, hash)
        PinGuard.noteAttempt(ctx, ok)
        return ok
    }

    /** كود التفعيل المخزّن — من [LicenseStore] (مشفّر، ومهاجَر من الشكل القديم لو لزم). */
    fun activationCode(ctx: Context): String = LicenseStore.code(ctx)

    fun licenseExpires(ctx: Context): String = LicenseStore.expires(ctx)

    /** **بصمة الجهاز** بنفس طريقة الويب: SHA-256 لرقم أندرويد، أول ١٠ حروف base32. */
    fun deviceFingerprint(ctx: Context): String {
        val raw = try {
            "android:" + android.provider.Settings.Secure.getString(ctx.contentResolver, android.provider.Settings.Secure.ANDROID_ID)
        } catch (e: Throwable) {
            "android:unknown"
        }
        return License.fingerprintOf(raw)
    }

    /**
     * **التفعيل بيتحفظ بالبصمة اللي اتوقّع عليها الكود**، والتحقق بعد كده بيستخدمها هي مش بصمة
     * النهاردة — عشان تحديث البرنامج ما يقفلش عميل دافع.
     */
    fun saveLicense(ctx: Context, code: String, expires: String, phone: String, device: String): Boolean =
        LicenseStore.save(
            ctx,
            StoredLicense(
                code = code,
                expires = expires,
                phone = phone,
                device = device,
                lastSeenDay = LicenseStore.today(ctx),
                legacy = false,
            ),
        )

    fun licenseDevice(ctx: Context): String = prefs(ctx).getString("license_device", "") ?: ""

    /**
     * **مدفوع النهاردة؟** — من [LicenseStore]: التوقيع بيتحقق كل مرة، والبصمة بتتقارن، والساعة
     * ما بترجعش. مفيش نص تاريخ بيتقرا لوحده تاني.
     */
    fun isPaid(ctx: Context): Boolean = LicenseStore.paid(ctx)

    // `setActivationCode` اتشالت: كانت بتكتب كود من غير تحقق — باب تاني للتفعيل.

    fun save(ctx: Context, name: String, phone: String) {
        prefs(ctx).edit()
            .putString(KEY_NAME, name)
            .putString(KEY_PHONE, phone)
            .putBoolean(KEY_FIRST_OPEN, true)
            .apply()
    }
}
