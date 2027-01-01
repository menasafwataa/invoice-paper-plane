package com.almandoub.nativeapp

import android.content.Context
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * **الصلاحيات بتتنفّذ على المستندات** (١ يناير ٢٠٢٧).
 *
 * قبل كده: الحذف بس هو اللي كان بيقرا مفتاحه. التعديل والنسخ وتعديل السند وحذفه والرصيد
 * الافتتاحي كانوا مفتوحين لأي دور — مندوب يقدر يفتح فاتورة ويغيّر بنودها ومدفوعها.
 * الاختبارات دي بتقيس القرار (نفس اللي الشاشات بتسأله) من غير ما تفتح شاشة.
 *
 * **قرار مينا ١ يناير:** التعديل والنسخ لصاحب الشغل، والحذف لوحده مقفول.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class DocumentPermissionsTest {

    /** **قاعدة الاختبار عادية مش مشفّرة**: SQLCipher مش بتتحمّل على الـJVM — الإنتاج مش متأثر. */
    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    /**
     * **الدور مالك قبل كل تست وبعده**: `the_device_role_closes_the_buttons_on_the_phone` بيحوّل
     * الجهاز لمندوب، والقيمة دي بتفضل في `SecureStore` والكاش بعد التست — فتست تاني بيقرا
     * «مندوب» وهو متوقع مالك.
     */
    @Before
    fun ownerDevice() = TestState.resetRole(ctx)

    @After
    fun restoreOwner() = TestState.resetRole(ctx)

    private fun person(role: Role) = Person("u-${role.key}", role.label, role)

    /** **١ — التعديل والنسخ مفتوحين لصاحب الشغل، والحذف مقفول.** */
    @Test
    fun invoice_edit_and_copy_are_open_for_rep_and_supervisor_but_delete_is_not() {
        for (action in listOf(DocAction.INVOICE_EDIT, DocAction.INVOICE_COPY)) {
            assertNull(action.label, docRefusal(PermissionRows(), person(Role.REP), action))
            assertNull(action.label, docRefusal(PermissionRows(), person(Role.SUPERVISOR), action))
            assertNull(action.label, docRefusal(PermissionRows(), person(Role.OWNER), action))
            assertNull(action.label, docRefusal(PermissionRows(), person(Role.MANAGER), action))
        }
        // الحذف: المالك والمدير بس
        assertNotNull(docRefusal(PermissionRows(), person(Role.REP), DocAction.INVOICE_DELETE))
        assertNotNull(docRefusal(PermissionRows(), person(Role.SUPERVISOR), DocAction.INVOICE_DELETE))
        assertNull(docRefusal(PermissionRows(), person(Role.OWNER), DocAction.INVOICE_DELETE))
        assertNull(docRefusal(PermissionRows(), person(Role.MANAGER), DocAction.INVOICE_DELETE))
        // والرسالة بتقول السبب والدور، مش بتسكت
        val reason = docRefusal(PermissionRows(), person(Role.REP), DocAction.INVOICE_DELETE)!!
        assertTrue(reason, reason.contains("مندوب"))
    }

    /** **صاحب الحساب يفتح الحذف لمندوب واحد بس** — من غير ما يفتحه للكل. */
    @Test
    fun the_owner_can_open_deleting_for_one_rep_alone() {
        val one = PermissionRows(users = mapOf("u-rep:invoice_delete" to true))
        assertNull(docRefusal(one, person(Role.REP), DocAction.INVOICE_DELETE))
        assertNotNull(docRefusal(one, person(Role.SUPERVISOR), DocAction.INVOICE_DELETE))
        assertNotNull(docRefusal(PermissionRows(), person(Role.REP), DocAction.INVOICE_DELETE))
        // والتخصيص بالاسم بيغلب صف الدور
        val repClosed = PermissionRows(
            users = mapOf("u-rep:invoice_edit_delete" to true),
            roles = mapOf("rep:invoice_edit_delete" to false),
        )
        assertNull(docRefusal(repClosed, person(Role.REP), DocAction.INVOICE_EDIT))
    }

    /** **٢ — السند ليه مفتاحين** بنفس القاعدة، ومستقلين عن مفاتيح الفواتير. */
    @Test
    fun vouchers_have_their_own_keys_and_the_same_split() {
        assertTrue(PERMISSION_KEYS.any { it.key == DocAction.VOUCHER_EDIT.key })
        assertTrue(PERMISSION_KEYS.any { it.key == DocAction.VOUCHER_DELETE.key })
        assertTrue(permissionDefault(Role.REP, DocAction.VOUCHER_EDIT.key))
        assertFalse(permissionDefault(Role.REP, DocAction.VOUCHER_DELETE.key))
        assertNull(docRefusal(PermissionRows(), person(Role.REP), DocAction.VOUCHER_EDIT))
        assertNotNull(docRefusal(PermissionRows(), person(Role.REP), DocAction.VOUCHER_DELETE))
        assertNull(docRefusal(PermissionRows(), person(Role.OWNER), DocAction.VOUCHER_DELETE))
        assertNull(docRefusal(PermissionRows(), person(Role.MANAGER), DocAction.VOUCHER_DELETE))
        // أمين الخزنة بيصلّح سنداته وما بيمسحش
        assertNull(docRefusal(PermissionRows(), person(Role.CASHIER), DocAction.VOUCHER_EDIT))
        assertNotNull(docRefusal(PermissionRows(), person(Role.CASHIER), DocAction.VOUCHER_DELETE))

        // مفتاح السندات ما بيفتحش الفواتير، والعكس
        val vouchersOnly = PermissionRows(roles = mapOf("storekeeper:voucher_edit_delete" to true))
        assertNull(docRefusal(vouchersOnly, person(Role.STOREKEEPER), DocAction.VOUCHER_EDIT))
        assertNotNull(docRefusal(vouchersOnly, person(Role.STOREKEEPER), DocAction.INVOICE_EDIT))
        val invoicesOnly = PermissionRows(roles = mapOf("storekeeper:invoice_edit_delete" to true))
        assertNull(docRefusal(invoicesOnly, person(Role.STOREKEEPER), DocAction.INVOICE_EDIT))
        assertNotNull(docRefusal(invoicesOnly, person(Role.STOREKEEPER), DocAction.VOUCHER_EDIT))
    }

    /** **٣ — الرصيد الافتتاحي لصاحب الحساب والمدير بس** (بيحرّك فلوس من غير فاتورة ولا سند). */
    @Test
    fun the_opening_balance_is_admin_only_by_default() {
        assertNull(docRefusal(PermissionRows(), person(Role.OWNER), DocAction.PARTY_OPENING))
        assertNull(docRefusal(PermissionRows(), person(Role.MANAGER), DocAction.PARTY_OPENING))
        for (role in listOf(Role.SUPERVISOR, Role.REP, Role.STOREKEEPER, Role.CASHIER, Role.ACCOUNTANT, Role.AUDITOR)) {
            assertNotNull(role.label, docRefusal(PermissionRows(), person(role), DocAction.PARTY_OPENING))
        }
    }

    /** **٤ — المستند بتاع مين**: الفلتر بيخبّي شغل حد تاني لما نعرف مين إحنا. */
    @Test
    fun a_document_is_hidden_only_when_the_device_knows_who_it_is() {
        val rep = computeRepScope(Role.REP, "u-1")
        // عارفين نفسنا: شغل حد تاني بيتخبى
        assertTrue(docVisibleToRep("u-1", rep, "u-1"))
        assertFalse(docVisibleToRep("u-2", rep, "u-1"))
        // من غير هوية على الجهاز ما بنخبيش شغل حد: `rep_id` هو مندوب العمولة مش اللي كتب
        // المستند، والفواتير المستوردة كلها بلا مندوب — الفلتر الأعمى كان هيخبّي شغله هو
        assertTrue(docVisibleToRep("u-2", rep, null))
        assertTrue(docVisibleToRep(null, rep, "u-1"))
        // المالك والمدير من غير فلتر، والمستخدم الواحد كمان
        assertTrue(docVisibleToRep("u-2", computeRepScope(Role.OWNER, "u-1"), "u-1"))
        assertTrue(docVisibleToRep("u-2", computeRepScope(Role.MANAGER, "u-1"), "u-1"))
        assertTrue(docVisibleToRep("u-2", currentRepScope(Role.REP, "u-1", localOnly = true), "u-1"))
    }

    /** **دور الجهاز بيقفل الزرار فعلاً** — نفس السؤال اللي الشاشات بتسأله قبل ما ترسم. */
    @Test
    fun the_device_role_closes_the_buttons_on_the_phone() {
        AndroidDb.reset(ctx)
        // الجهاز بيبدأ مالك: كله مفتوح
        assertEquals(Role.OWNER, StoreInfo.roleOf(ctx))
        assertTrue(StoreInfo.canEditInvoice(ctx))
        assertTrue(StoreInfo.canDeleteInvoice(ctx))
        assertTrue(StoreInfo.canEditVoucher(ctx))
        assertTrue(StoreInfo.canDeleteVoucher(ctx))
        assertTrue(StoreInfo.canEditOpeningBalance(ctx))
        assertNull(StoreInfo.refusalFor(ctx, DocAction.INVOICE_EDIT))

        // وبعد ما الدور يبقى مندوب: التعديل والنسخ فاضلين، والحذف والرصيد الافتتاحي مقفولين
        // **٦ أرقام**: قاعدة الأمان (١ يناير ٢٠٢٧) بترفض أي رقم أقصر — `RoleSwitch.PIN_MIN = 6`.
        // الرقم هنا ٦ أرقام ومش متكرر، فبينجح في `pinProblem` وبيعدّي.
        val pin = "135790"
        assertEquals(RoleSwitch.PIN_MIN, pin.length)
        assertNull(StoreInfo.setRolePin(ctx, pin))
        assertNull(StoreInfo.changeRole(ctx, Role.REP, pin))
        assertEquals(Role.REP, StoreInfo.roleOf(ctx))
        assertTrue(StoreInfo.canEditInvoice(ctx))
        assertTrue(StoreInfo.canEditVoucher(ctx))
        assertFalse(StoreInfo.canDeleteInvoice(ctx))
        assertFalse(StoreInfo.canDeleteVoucher(ctx))
        assertFalse(StoreInfo.canEditOpeningBalance(ctx))
        assertNotNull(StoreInfo.refusalFor(ctx, DocAction.INVOICE_DELETE))
        assertNotNull(StoreInfo.refusalFor(ctx, DocAction.VOUCHER_DELETE))
        assertNotNull(StoreInfo.refusalFor(ctx, DocAction.PARTY_OPENING))
        // والمستخدم الواحد: مفيش فلتر، فالمستند بيتعرض
        assertTrue(StoreInfo.canSee(ctx, "someone-else"))
    }

    /** **الرصيد الافتتاحي بيتسجل بالفرق** — مين، إمتى، من كام لكام. */
    @Test
    fun changing_the_opening_balance_leaves_a_line_with_before_and_after() {
        AndroidDb.reset(ctx)
        val db = AndroidDb.get(ctx)
        PartyOpeningLog.record(db, "party-1", before = 1000.0, after = 1500.0, action = "تعديل")
        val entry = db.logFor("party-1").firstOrNull { it.field == PartyOpeningLog.FIELD }
        assertNotNull(entry)
        assertEquals("تعديل", entry!!.action)
        assertEquals("1000", entry.oldValue)
        assertEquals("1500", entry.newValue)
        assertTrue(entry.atIso.isNotBlank())

        // طرف جديد برصيد افتتاحي: السطر بيقول «إنشاء» وبلا «قبل»
        PartyOpeningLog.record(db, "party-2", before = null, after = 250.5, action = "إنشاء")
        val created = db.logFor("party-2").first { it.field == PartyOpeningLog.FIELD }
        assertEquals("إنشاء", created.action)
        assertNull(created.oldValue)
        assertEquals("250.50", created.newValue)
    }

    /** **قايمة السندات الفاضية بتقول إنها فاضية** بدل ما تفضل بيضا ساكتة. */
    @Test
    fun an_empty_voucher_list_says_so() {
        AndroidDb.reset(ctx)
        val activity = Robolectric.buildActivity(VouchersActivity::class.java).setup().get()
        settle()
        val shown = visibleTexts(activity.window.decorView)
        assertTrue(shown.toString(), shown.any { it.contains("مفيش سندات") })
    }

    private fun settle(times: Int = 30) {
        repeat(times) {
            try {
                Thread.sleep(40)
            } catch (e: InterruptedException) {
            }
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    /** نصوص الـTextView الظاهرة بس — المخفي مش جزء من اللي المستخدم شايفه. */
    private fun visibleTexts(view: View?): List<String> {
        if (view == null || view.visibility != View.VISIBLE) return emptyList()
        val out = ArrayList<String>()
        if (view is TextView) out.add(view.text?.toString().orEmpty())
        if (view is ViewGroup) {
            for (i in 0 until view.childCount) out.addAll(visibleTexts(view.getChildAt(i)))
        }
        return out
    }
}
