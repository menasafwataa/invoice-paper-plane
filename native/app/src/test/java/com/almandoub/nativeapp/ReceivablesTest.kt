package com.almandoub.nativeapp

import android.content.Context
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.io.FileInputStream

/** الأرقام الخام للمستحق على العملاء والموردين من ملف ٢٨/١٢ — للمقارنة برقم التصميم. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ReceivablesTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun receivables_raw_numbers() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use { s.importBackup(it) }
        val rc = s.receivables()
        println("== العملاء: المستحق ${"%,.2f".format(rc.owed)} · عليهم ${rc.debtors} · مصفّر ${rc.settled} · لهم ${rc.creditors}")
        for (kind in listOf("customer", "supplier")) {
            val all = s.partiesPage(0, 100000, kind, null)
            val pos = all.filter { it.balance > 0.004 }
            val neg = all.filter { it.balance < -0.004 }
            val zero = all.filter { Math.abs(it.balance) <= 0.004 }
            println("== $kind: الكل ${all.size} · عليهم ${pos.size} بمجموع ${"%,.2f".format(pos.sumOf { it.balance })}" +
                " · لهم ${neg.size} بمجموع ${"%,.2f".format(neg.sumOf { it.balance })} · مصفّر ${zero.size}")
            println("   أكبر ٣ عليهم: " + pos.sortedByDescending { it.balance }.take(3).joinToString { it.name + "=" + "%,.2f".format(it.balance) })
            println("   اللي لهم: " + neg.joinToString { it.name + "=" + "%,.2f".format(it.balance) })
        }
    }
}
