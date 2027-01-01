package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.sql.Connection
import java.sql.DriverManager
import java.util.zip.GZIPInputStream

/**
 * **عدّ الفواتير على الفهرس · والصور مش في النسخة** (مراجعة ١ يناير).
 *
 * ١) الفلتر بقى `kept = 1` بدل `COALESCE(kept,1) = 1` عشان الفهرس يشتغل، والصف القديم اللي
 *    `kept` بتاعه فاضي بيتعبّى ١ — فمفيش صف بيختفي من العدّاد.
 * ٢) `doc_photos` (الصور base64) خرجت من النسخة الافتراضية: كانت بتضاعف الحجم والوقت.
 */
class KeptIndexAndExportTest {

    /** عمود الصورة — بيتبني في التست. */
    /**
     * **حمولة صغيرة عن قصد**: الحاجة اللي بنثبتها إن أي نص أطول من ٣٠٠ حرف بيتصدّر فاضي —
     * مش محتاجين صورة ٢ ميجا، والـsqlite في الهارنس بيرفض الحجم الكبير (`SQLITE_TOOBIG`).
     */
    private val PAYLOAD = "A".repeat(1000)

    private var ctxConn: Connection? = null

    private fun bench(): Pair<BackupStore, Connection> {
        val file = File.createTempFile("almandoub-kept", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store to conn
    }

    @Test
    fun a_row_without_kept_is_backfilled_and_still_counted() {
        val (s, conn) = bench()
        val party = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 100.0))
        val inv = s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party, partyName = "عميل",
                createdAt = "2027-01-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(item, "صنف", "قطعة", 1.0, 100.0)),
            ),
        )
        assertEquals("قبل", 1, s.countInvoices())

        // صف قديم: `kept` فاضي
        conn.createStatement().use { st ->
            st.executeUpdate("UPDATE invoices SET kept = NULL WHERE id = '$inv'")
            st.executeUpdate("DELETE FROM meta WHERE key = 'kept_backfill'")
        }
        s.ensureAdditions()

        assertEquals("مفيش صف بلا kept", 0,
            (s.dumpQuery("SELECT COUNT(*) FROM invoices WHERE kept IS NULL").firstOrNull()?.firstOrNull() as? Number)?.toInt())
        assertEquals("والعدّاد ما نقصش", 1, s.countInvoices())
    }

    @Test
    fun the_backup_does_not_carry_the_photos() {
        val (s, conn) = bench()
        ctxConn = conn
        val party = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val item = s.saveItem(BackupStore.ItemDraft(name = "صنف", salePrice = 100.0))
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = "credit_sale", partyId = party, partyName = "عميل",
                createdAt = "2027-01-01T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(item, "صنف", "قطعة", 1.0, 100.0)),
            ),
        )

        // صورة (نص طويل) في عمود `file` زي ما الشاشة بتكتبها — أطول من حد الـ٣٠٠
        ctxConn!!.createStatement().use { st ->
            st.executeUpdate(
                "INSERT INTO doc_photos(id, doc_id, file, bytes, created_ms, created_by)" +
                    " VALUES('ph1', 'doc1', '$PAYLOAD', ${PAYLOAD.length}, 1000, 'local')",
            )
        }

        val out = ByteArrayOutputStream()
        s.exportBackup(out)
        val json = GZIPInputStream(out.toByteArray().inputStream()).reader(Charsets.UTF_8).readText()

        assertTrue("النسخة فيها الفواتير", json.contains("\"invoices\""))
        // **القايمة بترجع، والحمولة لأ**
        assertTrue("قايمة الصور موجودة", json.contains("\"doc_photos\""))
        assertFalse("والصورة نفسها مش في الملف", json.contains(PAYLOAD))
    }
}
