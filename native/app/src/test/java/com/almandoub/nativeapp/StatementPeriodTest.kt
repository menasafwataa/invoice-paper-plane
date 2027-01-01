package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **كشف الحساب بفترة**: الرصيد الافتتاحي قبل «من» لازم يظهر، والمجاميع للفترة بس.
 * السيناريو اللي مينا قاله: رصيد سابق ١٠٠٠، حركتين في الفترة (+٥٠٠، −٢٠٠) → الرصيد ١٣٠٠.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class StatementPeriodTest {
    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun sale(s: BackupStore, party: String, day: String, amount: Double, paid: Double = 0.0): String {
        val item = s.itemsPage(0, 1, null).firstOrNull()?.id
            ?: s.saveItem(BackupStore.ItemDraft(name = "صنف الفترة", salePrice = 1.0))
        return s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party, partyName = "عميل الفترة",
                createdAt = day + "T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(item, "صنف الفترة", "حبة", qty = 1.0, price = amount)),
                paid = paid,
            ),
        )
    }

    @Test
    fun period_starts_from_the_balance_before_it() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val party = s.saveParty(
            BackupStore.PartyDraft(kind = "customer", name = "عميل الفترة", phone = null, openingBalance = 1000.0),
        )
        sale(s, party, "2026-12-20", 300.0)          // قبل الفترة
        sale(s, party, "2027-01-10", 500.0)          // داخل الفترة
        val v = s.saveVoucher(
            BackupStore.VoucherDraft(
                partyType = "customer", partyId = party, amount = 200.0, method = "نقدي",
                direction = "in", createdAt = "2027-01-20T10:00:00Z", invoiceId = null,
            ),
        )
        check(v.isNotEmpty())

        val st = s.partyStatement(party, "2027-01-01", "2027-02-28")!!
        println("== الكشف: سابق ${Paper.money(st.opening)} · مدين ${Paper.money(st.debit)} · دائن ${Paper.money(st.credit)} · صافي ${Paper.money(st.net)} · الحالي ${Paper.money(st.closing)} · سطور ${st.rows.size}")

        // **الرصيد الافتتاحي = ١٠٠٠ + ٣٠٠ اللي قبل الفترة**، مش صفر ومش ١٣٠٠
        assertEquals("الرصيد السابق", 1300.0, st.opening, 0.005)
        assertEquals("مدين الفترة", 500.0, st.debit, 0.005)
        assertEquals("دائن الفترة", 200.0, st.credit, 0.005)
        assertEquals("الصافي", 300.0, st.net, 0.005)
        assertEquals("الرصيد الحالي", 1600.0, st.closing, 0.005)
        // المجاميع ما فيهاش الـ١٠٠٠ ولا الـ٣٠٠ اللي قبل الفترة
        assertEquals("سطور الفترة", 2, st.rows.size)

        // «الكل» بيرجّع كل الحركات والرصيد النهائي زي رصيد الطرف
        val all = s.partyStatement(party)!!
        val balance = s.partiesPage(0, 10, "customer", null).first { it.id == party }.balance
        println("== الكل: سطور ${all.rows.size} · الحالي ${Paper.money(all.closing)} · رصيد الطرف ${Paper.money(balance)}")
        assertEquals("كل الحركات", 3, all.rows.size)
        assertEquals("رصيد الطرف = ختام الكشف", balance, all.closing, 0.005)
    }

    /** **الكشف الحراري**: نفس أرقام A4 — رصيد سابق والمجاميع والرصيد، والفترة. */
    @Test
    fun thermal_statement_has_the_same_numbers() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val party = s.saveParty(
            BackupStore.PartyDraft(kind = "customer", name = "عميل حراري", phone = "01000000000", openingBalance = 1000.0),
        )
        sale(s, party, "2027-01-10", 500.0)
        val st = s.partyStatement(party, "2027-01-01", "2027-02-28")!!
        val html = Paper.statementThermalHtml(st, "محل مينا", "01000000000", "2027-01-01", "2027-02-28")
        println("== حراري: طول " + html.length)
        for (needle in listOf("80mm", "رصيد سابق", "مدين", "دائن", "الصافي", "الرصيد", "1,500.00", "500.00")) {
            org.junit.Assert.assertTrue("ناقص في الحراري: " + needle, html.contains(needle))
        }
        // **نفس أرقام A4**: الافتتاحي والختامي زي ما هما
        org.junit.Assert.assertTrue(html.contains(Paper.money(st.opening)))
        org.junit.Assert.assertTrue(html.contains(Paper.money(st.closing)))
    }
}
