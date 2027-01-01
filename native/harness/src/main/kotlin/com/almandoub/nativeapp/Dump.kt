package com.almandoub.nativeapp

import java.io.File
import java.sql.DriverManager

/** **تفريغ ناتج تقرير الأصناف** صف بصف — للمقارنة قبل/بعد أي تغيير. */
fun main(args: Array<String>) {
    val path = args[0]
    val out = File(args[1])
    val c = DriverManager.getConnection("jdbc:sqlite:$path")
    val store = BackupStore(JdbcSql(c)) { File(path).length() }
    if (args.getOrNull(2) == "rebuild") {
        val t = System.nanoTime()
        store.rebuildDailyProducts()
        println("REBUILD ms=" + (System.nanoTime() - t) / 1_000_000 + " ready=" + store.dailyProductsReady())
    }
    val ranges = listOf(
        "شهر" to ("2026-12-01" to "2026-12-31"),
        "سنة" to ("2026-01-01" to "2026-12-31"),
        "كل" to ("1900-01-01" to "9999-12-31"),
    )
    val sb = StringBuilder()
    for ((label, r) in ranges) {
        for (kind in listOf(Reports.Kind.PRODUCTS_DAY, Reports.Kind.PRODUCTS_MONTH)) {
            val s = Reports.sheet(store, kind, r.first, r.second, "2027-01-01")
            sb.append("== ").append(label).append(' ').append(kind.name).append('\n')
            for (l in s.summary) sb.append("S|").append(l.label).append('|').append(l.value).append('\n')
            for (b in s.blocks) for (row in b.rows) sb.append("R|").append(row.joinToString("|")).append('\n')
        }
    }
    out.writeText(sb.toString())
    println("DUMP lines=" + sb.lines().size + " -> " + out.path)
}
