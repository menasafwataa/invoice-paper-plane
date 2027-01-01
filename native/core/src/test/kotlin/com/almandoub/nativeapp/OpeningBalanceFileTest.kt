package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **الرصيد الافتتاحي في الملف مش في الشاشة بس** (عيب ١٠): تسوية «احفظ الفواتير» كانت بتكتب
 * `parties.opening_balance` في جدول العرض، والتصدير بيقرا من `chunks` — فالنسخة تطلع بأصفار.
 */
class OpeningBalanceFileTest {

    private class Bench(val file: File, val store: BackupStore)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-opening", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return Bench(file, store)
    }

    @Test
    fun reconciledOpeningBalanceGoesIntoTheFileToo() {
        val b = bench()
        b.store.saveParty(BackupStore.PartyDraft(kind = "customer", name = "شنودة"))
        val pid = b.store.dumpQuery("SELECT id FROM parties WHERE name = 'شنودة'").first()[0] as String

        val plan = Hafez.Plan(
            dues = mapOf(pid to 7100.0), parties = 1, invoices = 0, payments = 0,
            products = 0, items = 0, cashSales = 0, creditSales = 0, receipts = 0,
            additions = 0, fileTotal = 0.0, filePaid = 0.0,
        )
        val adj = b.store.reconcileHafez(plan)
        assertEquals("فيه فرق واحد اتسجل", 1, adj.size)
        assertEquals("الافتتاحي في الجدول", 7100.0,
            (b.store.dumpQuery("SELECT opening_balance FROM parties WHERE id = ?", listOf(pid)).first()[0] as Number).toDouble(), 0.01)

        val out = ByteArrayOutputStream()
        b.store.exportBackup(out)
        val c = bench()
        c.store.importBackup(ByteArrayInputStream(out.toByteArray()))
        assertEquals("الافتتاحي رجع مع النسخة", 7100.0,
            (c.store.dumpQuery("SELECT opening_balance FROM parties WHERE id = ?", listOf(pid)).first()[0] as Number).toDouble(), 0.01)
    }
}
