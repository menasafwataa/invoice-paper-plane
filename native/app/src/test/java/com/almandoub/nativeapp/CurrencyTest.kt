package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.time.Instant

/**
 * **رمز العملة**: بييجي من جدول `settings`، افتراضي «ج.م»، وبيظهر على **كل** رقم مالي
 * من `Paper.money` / `Tokens.money` — الشاشات والتقارير والمطبوعات والمشاركة.
 *
 * الاختبارات دي بتقيس الحاجتين اللي العميل بيشتكي منهم: رقم من غير رمز، ورمز بيتغيّر
 * في شاشة ويفضل قديم في شاشة تانية.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class CurrencyTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    /** من غير أي إعداد: الافتراضي «ج.م» على الرقم. */
    @Test
    fun the_default_symbol_is_the_egyptian_pound_on_every_number() {
        val s = store()
        assertEquals("ج.م", Currency.symbol)
        assertEquals("6,240.00\u00A0ج.م", Paper.money(6240.0))
        assertEquals("0.00\u00A0ج.م", Tokens.money(0.0))
        // الرقم لوحده (للخانات اللي بتتحوّل لرقم) من غير رمز
        assertEquals("6,240.00", Paper.amount(6240.0))
        assertEquals(null, s.currencySymbol())
    }

    /** رمز مخصص من الإعدادات بيظهر في كل مكان، ومفيش رقم مالي من غيره. */
    @Test
    fun a_custom_symbol_reaches_every_number_on_screen_and_on_paper() {
        val s = store()
        s.setCurrencySymbol("ر.س")
        Currency.set(s.currencySymbol())
        assertEquals("ر.س", Currency.symbol)

        // الشاشة
        assertEquals("1,234.50\u00A0ر.س", Tokens.money(1234.5))
        // رقم عربي جوه سطر (نفس الدالة + عزل اتجاه)
        assertTrue(Tokens.moneyLtr(99.0).contains("99.00\u00A0ر.س"))

        val product = s.saveItem(BackupStore.ItemDraft(name = "صنف عملة", unit = "قطعة", salePrice = 100.0))
        val customer = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل عملة", openingBalance = 500.0))
        val id = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale",
                partyId = customer,
                partyName = "عميل عملة",
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(product, "صنف عملة", "قطعة", qty = 2.0, price = 100.0)),
            ),
        )
        val d = s.invoiceDetail(id)!!

        // الورق: كل سطر مالي في الـHTML فيه الرمز
        val html = Paper.printHtml(d, Paper.Ctx("محل العملة"))
        assertTrue("الفاتورة المطبوعة فيها رمز العملة", html.contains("ر.س"))
        val thermal = Paper.thermalHtml(d, Paper.Ctx("محل العملة"))
        assertTrue("الإيصال الحراري فيه رمز العملة", thermal.contains("ر.س"))
        val statement = s.partyStatement(customer)?.let { Paper.statementHtml(it, Paper.Ctx("محل العملة")) } ?: ""
        assertTrue("كشف الحساب فيه رمز العملة", statement.contains("ر.س"))
        // والمشاركة
        val share = Paper.shareText(d, Paper.Ctx("محل العملة"))
        assertTrue("نص المشاركة فيه رمز العملة", share.contains("ر.س"))
        // ومفيش رقم مالي في الورق من غير الرمز: كل سطر في بلوك الحساب فيه الرمز
        for (line in Paper.accountLines(d)) {
            assertTrue("سطر «${line.label}» من غير رمز", line.value.contains("ر.س"))
        }
    }

    /** الرمز بيتحفظ في القاعدة وبيترجع يتقرا في فتحة جديدة — ومن غير ما يلمس أي رقم. */
    @Test
    fun the_symbol_survives_a_reopen_and_comes_back_from_the_settings_table() {
        val s = store()
        s.setCurrencySymbol("ر.س")
        // فتحة جديدة بنفس ملف القاعدة (زي ما التطبيق بيتقفل ويتفتح): القيمة موجودة في جدول settings
        AndroidDb.closeCurrent()
        val again = AndroidDb.get(ctx)
        assertEquals("ر.س", again.currencySymbol())
        assertEquals("الرمز اتطبّق على الدوال المشتركة", "ر.س", Currency.symbol)
    }

    /** رمز فاضي أو مسافات = الافتراضي: مفيش رقم من غير رمز. */
    @Test
    fun an_empty_symbol_falls_back_to_the_default() {
        val s = store()
        s.setCurrencySymbol("   ")
        Currency.set(s.currencySymbol())
        assertEquals("ج.م", Currency.symbol)
        Currency.set(null)
        assertEquals("ج.م", Currency.symbol)
    }

    /** رقم منسّق وصل لخانة إدخال بيتقري عادي، والرمز اللي لازق فيه ما يوقّفش الحساب. */
    @Test
    fun a_formatted_number_with_the_symbol_still_parses() {
        Currency.set("ر.س")
        assertEquals(6240.5, Tokens.parseNumber("6,240.50\u00A0ر.س")!!, 0.0001)
        assertEquals(6240.5, Tokens.parseNumber("6,240.50")!!, 0.0001)
        Currency.set(null)
    }

    /** اللي بيتطبع على الصنف/الفاتورة ما بيتغيّرش لما الرمز يتغيّر — الرمز عرض مش رقم. */
    @Test
    fun changing_the_symbol_changes_no_stored_number() {
        val s = store()
        val product = s.saveItem(BackupStore.ItemDraft(name = "صنف ثابت", unit = "قطعة", salePrice = 40.0))
        val before = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "cash_sale",
                partyId = null,
                partyName = "",
                createdAt = Instant.now().toString(),
                lines = listOf(BackupStore.DraftLine(product, "صنف ثابت", "قطعة", qty = 3.0, price = 40.0)),
            ),
        )
        val totalBefore = s.invoiceDetail(before)!!.total
        s.setCurrencySymbol("ر.س")
        Currency.set("ر.س")
        assertEquals(totalBefore, s.invoiceDetail(before)!!.total, 0.0001)
        assertEquals(120.0, totalBefore, 0.0001)
        assertFalse("الإجمالي المحفوظ مش نص", s.invoiceDetail(before)!!.total.toString().contains("ر.س"))
    }
}
