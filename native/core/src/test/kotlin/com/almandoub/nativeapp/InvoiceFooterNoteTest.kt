package com.almandoub.nativeapp

import com.almandoub.nativeapp.printing.ReceiptDoc
import com.almandoub.nativeapp.printing.Receipts
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.sql.Connection
import java.sql.DriverManager

class InvoiceFooterNoteTest {
    private val connections = mutableListOf<Connection>()
    private lateinit var store: BackupStore

    @Before fun setUp() {
        store = newStore()
    }

    @After fun tearDown() = connections.forEach { it.close() }

    private fun newStore(): BackupStore {
        Class.forName("org.sqlite.JDBC")
        val connection = DriverManager.getConnection("jdbc:sqlite::memory:")
        connections.add(connection)
        return BackupStore(TestSql(connection)).also {
            it.createSchema()
            it.markSchemaReady()
        }
    }

    private fun draft(note: String? = null, total: Double = 10.0) = BackupStore.InvoiceDraft(
        type = "credit_sale",
        partyId = null,
        partyName = "عميل",
        createdAt = "2027-01-01T10:00:00+02:00",
        lines = listOf(BackupStore.DraftLine(null, "صنف", "قطعة", 1.0, total)),
        footerNote = note,
    )

    @Test fun fixed_default_is_copied_only_to_new_invoices_and_the_invoice_can_override_it() {
        val oldId = store.saveInvoice(draft())
        assertNull(store.invoiceDetail(oldId)?.footerNote)
        store.setAppSetting("tax_rate", "14.5")
        store.setAppSetting(InvoiceFooterNote.SETTING_KEY, "ملاحظة ثابتة\nسطر ثاني\nسطر ثالث")
        val fixed = InvoiceFooterNote.initialForNewInvoice(store.appSetting(InvoiceFooterNote.SETTING_KEY))
        assertEquals("ملاحظة ثابتة\nسطر ثاني", fixed)
        val newId = store.saveInvoice(draft(fixed))
        assertEquals("ملاحظة ثابتة\nسطر ثاني", store.invoiceDetail(newId)?.footerNote)

        val updated = store.updateInvoice(newId, draft("ملاحظة خاصة\nللفاتورة", total = 10.0))
        assertTrue(updated)
        assertEquals("ملاحظة خاصة\nللفاتورة", store.invoiceDetail(newId)?.footerNote)
        assertNull("الفاتورة القديمة ما اتعدلتش", store.invoiceDetail(oldId)?.footerNote)
        val nextId = store.saveInvoice(draft(fixed))
        assertEquals("ملاحظة ثابتة\nسطر ثاني", store.invoiceDetail(nextId)?.footerNote)
    }

    @Test fun note_is_rendered_on_screen_data_a4_thermal_and_share_and_blank_is_omitted() {
        val id = store.saveInvoice(draft("ملاحظة خاصة\nالسطر الثاني"))
        val detail = store.invoiceDetail(id)!!
        assertEquals("ملاحظة خاصة\nالسطر الثاني", detail.footerNote)
        assertTrue(Paper.printHtml(detail, Paper.Ctx("المحل")).contains("ملاحظة خاصة<br>السطر الثاني"))
        assertTrue(Paper.thermalHtml(detail, Paper.Ctx("المحل")).contains("ملاحظة خاصة<br>السطر الثاني"))
        assertTrue(Paper.shareText(detail, Paper.Ctx("المحل")).contains("ملاحظة: ملاحظة خاصة\nالسطر الثاني"))
        assertTrue(Receipts.invoice(detail, "المحل", logo = false).blocks.contains(ReceiptDoc.Block.Line("السطر الثاني")))

        val blank = store.invoiceDetail(store.saveInvoice(draft("  ")))!!
        assertNull(blank.footerNote)
        assertFalse(Paper.printHtml(blank, Paper.Ctx("المحل")).contains("class=\"footer-note\""))
        assertFalse(Paper.shareText(blank, Paper.Ctx("المحل")).contains("ملاحظة:"))
    }

    @Test fun export_and_import_keep_invoice_notes_without_changing_totals() {
        val id = store.saveInvoice(draft("ملاحظة محفوظة"))
        store.setAppSetting("tax_rate", "14.5")
        store.setAppSetting(InvoiceFooterNote.SETTING_KEY, "الافتراضي محفوظ")
        val before = store.invoiceDetail(id)!!
        val file = ByteArrayOutputStream()
        store.exportBackup(file)
        val restored = newStore()
        restored.importBackup(ByteArrayInputStream(file.toByteArray()))
        val after = restored.invoiceDetail(id)!!
        assertEquals("ملاحظة محفوظة", after.footerNote)
        assertEquals(before.total, after.total, 0.0)
        assertEquals(before.paidStored, after.paidStored, 0.0)
        assertEquals("14.5", restored.appSetting("tax_rate"))
        assertEquals("الافتراضي محفوظ", restored.appSetting(InvoiceFooterNote.SETTING_KEY))
    }
}
