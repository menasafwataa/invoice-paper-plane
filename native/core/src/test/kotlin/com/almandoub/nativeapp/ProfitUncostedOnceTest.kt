package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **تقرير الأرباح بيتقرا مرة واحدة** (١ يناير ٢٠٢٧).
 *
 * شاشة التقرير كانت بتعمل نداءين كاملين لنفس التقرير: واحد بيرسم الشاشة، وواحد تاني
 * (`itemProfitReport`) عشان تقرا `uncostedLines` بس — ١٢٠–١٢٨ مللي على ٣٠٠ ألف بند على
 * الكمبيوتر ⇒ ~ثانية على تليفون، في كل فتحة. الرقم بقى جوه نتيجة النداء الأول (`Sheet`).
 */
class ProfitUncostedOnceTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-profit-once", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    private fun grant() =
        PaidEntitlement.grant(PaidFeature.PROFIT, Entitlement.Paid("2027-06-30", "ABCDE-FGHIJ", 10))!!

    @Test
    fun the_report_carries_the_uncosted_count_so_one_call_is_enough() {
        val s = bench()
        val party = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 100.0))
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale",
                partyId = party,
                partyName = "عميل",
                createdAt = "2027-01-01T10:00:00Z",
                lines = listOf(
                    BackupStore.DraftLine(item, "صنف", "قطعة", 1.0, 100.0, unitCost = 60.0),
                    // بند بتكلفة صفر — ده اللي التحذير بيعده
                    BackupStore.DraftLine(item, "صنف", "قطعة", 1.0, 100.0, unitCost = 0.0),
                ),
            ),
        )

        val sheet = Reports.profit(s, "2027-01-01", "2027-01-31", grant = grant())
        assertEquals("بند واحد من غير تكلفة", 1, sheet.uncostedLines)
        // نفس الرقم اللي النداء التاني كان بيجيبه — والنداء التاني اتشال من الشاشة
        assertEquals(
            s.itemProfitReport("2027-01-01", "2027-01-31", 0).uncostedLines,
            sheet.uncostedLines,
        )
        // والتحذير بيظهر من نفس الرقم
        assertEquals(
            ProfitWarning.text(profit = true, fewer = 0, uncosted = sheet.uncostedLines),
            ProfitWarning.text(profit = true, fewer = 0, uncosted = 1),
        )
    }

    /** تقرير مش أرباح مابيشلش رقم — التحذير بيفضل على `fewer` بس. */
    @Test
    fun other_reports_carry_no_uncosted_count() {
        val s = bench()
        val party = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 100.0))
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale",
                partyId = party,
                partyName = "عميل",
                createdAt = "2027-01-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(item, "صنف", "قطعة", 1.0, 100.0, unitCost = 0.0)),
            ),
        )
        val sheet = Reports.sheet(s, Reports.Kind.BY_CUSTOMER, "2027-01-01", "2027-01-31", "2027-01-31")
        assertEquals(0, sheet.uncostedLines)
    }
}
