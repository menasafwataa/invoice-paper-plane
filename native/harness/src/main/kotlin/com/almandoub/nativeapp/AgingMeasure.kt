package com.almandoub.nativeapp

import java.io.File
import java.sql.DriverManager

/** قياس تقرير أعمار الديون قبل/بعد الجدول المشتق. */
fun main(args: Array<String>) {
    val path = args[0]
    val c = DriverManager.getConnection("jdbc:sqlite:$path")
    val store = BackupStore(JdbcSql(c)) { File(path).length() }
    val grant = PaidEntitlement.grant(PaidFeature.AGING, Entitlement.Paid("2100-01-01", "b", 9))!!
    fun run(tag: String) {
        val xs = ArrayList<Long>()
        repeat(3) {
            val t = System.nanoTime()
            Reports.aging(store, "1900-01-01", "9999-12-31", "2027-01-01", grant = grant)
            xs.add((System.nanoTime() - t) / 1_000_000)
        }
        println("$tag: " + xs.joinToString(" · ") + "  (أقل " + xs.min() + " · أعلى " + xs.max() + ")")
    }
    store.invalidatePartyDay()
    run("قبل (حساب خام)")
    val t = System.nanoTime()
    store.rebuildPartyDay()
    println("بناء الجدول: " + (System.nanoTime() - t) / 1_000_000 + " مللي · صفوف=" +
        c.createStatement().use { it.executeQuery("SELECT COUNT(*) FROM party_day").use { rs -> rs.next(); rs.getInt(1) } })
    run("بعد (جدول مشتق)")
}
