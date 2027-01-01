package com.almandoub.nativeapp

import java.io.File
import java.io.FileOutputStream
import java.sql.DriverManager

/**
 * **أربع قياسات على قاعدة مينا الحقيقية**: فتح بارد · أول حفظ بعد الفتح · ترقية المخطط · تصدير النسخة.
 * الفتح والترقية والحفظ كلهم من مسار `core` نفسه اللي على التليفون.
 */
fun main(args: Array<String>) {
    val path = args.getOrElse(0) { "/tmp/perf/real4.db" }
    val start = ProcessHandle.current().info().startInstant().orElse(null)
    fun sinceProcess(): Long = if (start == null) -1 else System.currentTimeMillis() - start.toEpochMilli()
    fun ms(t: Long) = (System.nanoTime() - t) / 1_000_000

    println("process_to_main=" + sinceProcess() + "ms")
    val t0 = System.nanoTime()
    val conn = DriverManager.getConnection("jdbc:sqlite:$path")
    println("open_connection=" + ms(t0))
    val store = BackupStore(JdbcSql(conn)) { File(path).length() }
    println("construct_store=" + ms(t0))
    val ready = store.schemaReady()
    val ta = System.nanoTime()
    if (!ready) store.migrate()
    println("migrate=" + (if (ready) "SKIPPED(schemaReady)" else ms(ta).toString()))
    val tb = System.nanoTime()
    store.ensureAdditions()
    println("ensureAdditions=" + ms(tb) + "  first_screen_ready_at=" + sinceProcess() + "ms")
    val tw = System.nanoTime()
    if (args.getOrNull(1) == "warm") store.pageInvoices(0, 1, null)
    println("warm=" + ms(tw))
    val ts = System.nanoTime()
    store.pageInvoices(0, 30, null)
    println("first_screen=" + ms(ts) + "  ready_total=" + sinceProcess() + "ms")

    val party = store.pagePartiesFiltered(0, 1, BackupStore.PartyFilter()).first()
    val items = store.pageItemsFiltered(0, 5, BackupStore.ItemFilter())
    fun draft() = BackupStore.InvoiceDraft(
        type = "credit_sale", partyId = party.id, partyName = party.name,
        createdAt = java.time.Instant.now().toString(),
        lines = items.map { BackupStore.DraftLine(it.id, it.name, it.unit, 2.0, 50.0, unitCost = 25.0) },
        paid = 0.0, paymentRecorded = false,
    )
    val f1 = System.nanoTime()
    store.saveInvoice(draft())
    println("first_save_after_cold_open=" + ms(f1))
    val f2 = System.nanoTime()
    store.saveInvoice(draft())
    println("second_save=" + ms(f2))

    // تصدير النسخة (المسار العادي — التشفير بيغلف نفس البايتات بعد كده)
    val te = System.nanoTime()
    val bytes = FileOutputStream("/tmp/perf/real4-backup.json").use { store.exportBackup(it) }
    println("export_backup_plain=" + ms(te) + " bytes=" + bytes)
    println("heap_used_mb=" + (Runtime.getRuntime().let { it.totalMemory() - it.freeMemory() } / 1024 / 1024))
}
