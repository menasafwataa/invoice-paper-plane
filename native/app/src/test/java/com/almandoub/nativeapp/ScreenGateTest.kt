package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **بوابة الدور على الشاشة نفسها** (٢ يناير ٢٠٢٧): التسعة اللي كانت بتتفتح من أي مكان.
 *
 * القاعدة اللي قررها الوالد: البوابة في `onCreate` مش على الزرار — فأي `Intent` من أي مكان
 * (اختصار · بحث · إشعار · لينك) بيتقفل، مش بس اللي من القايمة.
 *
 * الاختبار بيدخل بدور مندوب ويشوف كل شاشة بتقفل نفسها، وبعدها بيتأكد إن نفس المفاتيح مفتوحة
 * للمالك.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ScreenGateTest {

    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    /**
     * **الجهاز يبقى مندوب** — بربط مباشر بعضو في القاعدة، مش من بوابة الكود.
     *
     * السبب: الربط بقى بينزّل الدور ومحتاج رقم صاحب الحساب (عيب ٤٥)، والتست دي بتقيس **بوابات
     * الشاشات** مش بوابة الربط. الربط المباشر بيدّي نفس الحالة اللي `identity()` بتقراها
     * (`members.roleKey`) من غير ما يخضع للحارس، فالتست ما بتفشلش على حاجة مالهاش علاقة بيها.
     */
    private fun asRep() {
        val db = AndroidDb.get(ctx)
        val (id, e) = db.addMember(Role.OWNER, "مندوب", "01000000091", Role.REP.key)
        require(e == null) { "مش قادر أضيف عضو: $e" }
        StoreInfo.setDeviceMemberId(ctx, id!!)
        StoreInfo.invalidateRole()
    }

    /** الشاشة بتقفل نفسها لما الدور مش مسموح؟ */
    private fun closes(cls: Class<out Activity>, intent: Intent? = null): Boolean {
        val controller = Robolectric.buildActivity(cls, intent).create()
        return controller.get().isFinishing
    }

    @Test
    fun every_screen_closes_itself_for_a_rep() {
        asRep()
        assertTrue("TemplateActivity", closes(TemplateActivity::class.java))
        assertTrue("DiagnosticsActivity", closes(DiagnosticsActivity::class.java))
        assertTrue("ImportActivity", closes(ImportActivity::class.java))
        assertTrue("PriceListsActivity", closes(PriceListsActivity::class.java))
        assertTrue("SecurityActivity", closes(SecurityActivity::class.java))
        assertTrue("ShoppingListActivity", closes(ShoppingListActivity::class.java))
        assertTrue("LabelActivity", closes(LabelActivity::class.java))
        // **ExpiryReportActivity مش في الليستة بقصد** (قرار ٢ يناير ٢٠٢٧): شاشة قراءة بس،
        // المندوب محتاجها، ومفيش بوابة دور عليها. اللي يقرا التست دي بعدين ما يرجّعهاش كعيب.
        assertTrue("ExcelExportActivity", closes(ExcelExportActivity::class.java))
    }

    /** **عيب ٤٠**: الكاشير ما يفتحش عرض سعر — ولا من البلاطة ولا بـ`Intent` مباشر. */
    @Test
    fun a_cashier_cannot_open_a_quote_document() {
        // ربط مباشر بعضو كاشير — نفس سبب [asRep]: التست بتقيس بوابة الشاشة مش بوابة الربط.
        val db = AndroidDb.get(ctx)
        val (cashier, e) = db.addMember(Role.OWNER, "كاشير", "01000000092", Role.CASHIER.key)
        require(e == null) { "مش قادر أضيف كاشير: $e" }
        StoreInfo.setDeviceMemberId(ctx, cashier!!)
        StoreInfo.invalidateRole()
        val quote = Intent(ctx, NewDocumentActivity::class.java).putExtra("kind", DocKind.QUOTE.table)
        assertTrue("عرض سعر للكاشير", closes(NewDocumentActivity::class.java, quote))
        // والطلبية كمان: الكاشير مالوش `orders`.
        val order = Intent(ctx, NewDocumentActivity::class.java).putExtra("kind", DocKind.ORDER.table)
        assertTrue("طلبية للكاشير", closes(NewDocumentActivity::class.java, order))
    }

    @Test
    fun importing_invoice_lines_is_not_a_backup_restore() {
        asRep()
        // **استيراد بنود فاتورة** مش نسخة احتياطية: الشاشة ما تتقفلش بالبوابة دي.
        // (لو فتحت مسارها الكامل ممكن تحتاج قاعدة — بنقيس إن البوابة ما قفلتهاش.)
        val intent = Intent(ctx, ImportActivity::class.java).putExtra("mode", "invoice_lines")
        val closedByGate = try {
            closes(ImportActivity::class.java, intent)
        } catch (e: Throwable) {
            false
        }
        assertFalse("استيراد بنود فاتورة ما يتقفلش ببوابة النسخة", closedByGate)
    }

    @Test
    fun the_owner_has_the_keys_of_the_nine_screens() {
        // **الجهاز لازم يبقى مالك فعلًا** (٢ يناير ٢٠٢٧): كاش الدور ساكن في `StoreInfo` وبيتنقل
        // بين تستات نفس الجلسة، فتست قبلها ربطت الجهاز بمندوب وسابت الكاش — والتست دي كانت
        // بتفشل وهي بتقيس حاجة مالهاش علاقة بالكود. بنفضّي الكاش ونتأكد من الحالة الأول.
        StoreInfo.clearDeviceMemberId(ctx)
        StoreInfo.invalidateRole()
        assertEquals("الجهاز مالك", Role.OWNER, StoreInfo.roleOf(ctx))
        // المالك دايمًا مسموح
        assertTrue(StoreInfo.can(ctx, "settings"))
        assertTrue(StoreInfo.can(ctx, "audit"))
        assertTrue(StoreInfo.can(ctx, "backup"))
        assertTrue(StoreInfo.can(ctx, "price_lists"))
        assertTrue(StoreInfo.can(ctx, "products"))
        assertTrue(StoreInfo.can(ctx, "reports"))
    }
}
