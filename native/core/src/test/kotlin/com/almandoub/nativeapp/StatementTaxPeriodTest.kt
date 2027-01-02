package com.almandoub.nativeapp

import com.almandoub.nativeapp.backup.TestDb
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * **ضريبة كشف الحساب** (٢ يناير ٢٠٢٧ — عيب ٤٦ و٤٧): سطر «ضريبة القيمة المضافة» في الكشف كان
 * بيجمع ضريبة **كل** مستندات الطرف من أول يوم، جنب سطور بتقول «(الفترة)». وكان بيزوّد ضريبة
 * المرتجع بدل ما يقلّلها. الاتنين أرقام فلوس على ورق بيوصل للعميل.
 */
class StatementTaxPeriodTest {

    private fun store(): Pair<TestDb, String> {
        val db = TestDb.open(File(TestDb.tempDir(), "stmt-" + System.nanoTime() + ".db"))
        db.store.createSchema()
        db.store.markSchemaReady()
        val party = db.store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        return db to party
    }

    private fun invoice(db: TestDb, partyId: String, day: String, price: Double, type: String = "credit_sale") {
        db.store.saveInvoice(
            BackupStore.InvoiceDraft(
                type = type, partyId = partyId, partyName = "عميل",
                createdAt = day + "T10:00:00Z",
                lines = listOf(
                    BackupStore.DraftLine(productId = null, productName = "صنف", unit = "قطعة", qty = 1.0, price = price),
                ),
                taxRate = 14.0,
            ),
        )
    }

    /** **عيب ٤٦**: كشف شهر بيوري ضريبة الشهر بس — مش ضريبة العمر كله. */
    @Test
    fun the_statement_tax_is_the_tax_of_the_period_only() {
        val (db, party) = store()
        invoice(db, party, "2026-12-01", 500.0)   // بره الفترة · ضريبة ٧٠
        invoice(db, party, "2027-01-10", 1000.0)  // جوه الفترة · ضريبة ١٤٠

        val january = db.store.partyStatement(party, from = "2027-01-01", to = "2027-01-31")!!
        println("== ضريبة يناير: " + january.taxTotal + " · مدين " + january.debit + " · دائن " + january.credit)
        assertEquals("ضريبة الفترة = ضريبة مستندات يناير بس", 140.0, january.taxTotal, 0.001)

        val all = db.store.partyStatement(party)!!
        assertEquals("من غير فترة = كل المستندات", 210.0, all.taxTotal, 0.001)
    }

    /** **عيب ٤٧**: ضريبة مرتجع البيع بتقلّل الضريبة، مش بتزوّدها. */
    @Test
    fun a_sale_return_tax_reduces_the_statement_tax() {
        val (db, party) = store()
        invoice(db, party, "2027-01-10", 1000.0)                 // ضريبة ١٤٠
        invoice(db, party, "2027-01-12", 200.0, "sale_return")   // ضريبة ٢٨ (مرتجع)

        val january = db.store.partyStatement(party, from = "2027-01-01", to = "2027-01-31")!!
        println("== ضريبة يناير بعد المرتجع: " + january.taxTotal)
        assertEquals("ضريبة البيع − ضريبة المرتجع = ١٤٠ − ٢٨", 112.0, january.taxTotal, 0.001)
    }

    /** **عيب ٤٨**: كلمة اتجاه «الاجمالي» من الإجمالي نفسه، مش من الحساب السابق. */
    @Test
    fun the_grand_total_side_follows_the_grand_total() {
        val d = BackupStore.InvoiceDetail(
            id = "inv-48", number = "L-CS-48", type = "sale_return", partyId = "p1", partyName = "بيت الراوي",
            createdAt = "2027-01-12T10:00:00+02:00", subtotal = 300.0, discount = 0.0, extraCharges = 0.0,
            total = 300.0, paidStored = 0.0, paidShown = 0.0, remaining = 0.0, effectSide = "customer",
            effect = -300.0, notes = null,
            lines = listOf(BackupStore.Line(productName = "صنف", unit = null, qty = 1.0, price = 300.0, total = 300.0, code = null)),
            linesTotal = 300.0, partyBalance = 0.0, partyBalanceNote = null, kept = true, linesCount = 1,
            linesSum = 300.0,
            // الحساب السابق **عليكم** ١٠٠، والمرتجع ٣٠٠ ⇒ الإجمالي بقى **لكم** ٢٠٠.
            previousBalance = 100.0, balanceAfter = -200.0, balanceBlockJson = null,
            paidParts = emptyList(), refInvoiceId = null, refundCash = 0.0, extraChargesRaw = null, overpaid = 0.0,
            taxAmount = 0.0,
        )
        val lines = Paper.accountLines(d)
        val grand = lines.first { it.label.startsWith("الاجمالي") }
        println("== سطر الإجمالي: " + grand.label + " = " + grand.value)
        assertTrue("الرقم مطلق والكلمة هي اللي بتقول الناحية: " + grand.value, grand.value.contains("200.00"))
        // **الكلمة نفسها مش بتتكتب جنب «الاجمالي»** (شكل الورق: خمسة سطور بأسمائها). المقيس هنا
        // إن الرقم بيتطبع مطلق لما الاتجاه يبقى معروف من الإجمالي، مش بإشارة من الحساب السابق.
        assertTrue("الرقم مطلق مش سالب: " + grand.value, !grand.value.contains("-"))
    }
}
