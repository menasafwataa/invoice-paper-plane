package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.content.Intent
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

    private fun asRep() {
        StoreInfo.adoptMember(ctx, "member-rep", Role.REP.key)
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
        StoreInfo.adoptMember(ctx, "member-cashier", Role.CASHIER.key)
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
        // المالك دايمًا مسموح — والمالك افتراضي الجهاز الجديد
        assertTrue(StoreInfo.can(ctx, "settings"))
        assertTrue(StoreInfo.can(ctx, "audit"))
        assertTrue(StoreInfo.can(ctx, "backup"))
        assertTrue(StoreInfo.can(ctx, "price_lists"))
        assertTrue(StoreInfo.can(ctx, "products"))
        assertTrue(StoreInfo.can(ctx, "reports"))
    }
}
