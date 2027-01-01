package com.almandoub.nativeapp

import android.content.Context
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File

/**
 * **الاستيراد على ملفه الحقيقي: الزمن والرام وحجم القاعدة.**
 *
 * الرام بتتقاس على الـJVM اللي التست شغال عليه (مش PSS تليفون) — الرقم هنا سقف أعلى،
 * لأن آلة أندرويد بتضغط الذاكرة أكتر من JVM عادي.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ImportCostTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()
    private val file = RealData.require("/workspace/hf/hf.db")

    private fun usedMb(): Double {
        val r = Runtime.getRuntime()
        return (r.totalMemory() - r.freeMemory()) / 1024.0 / 1024.0
    }

    @Test
    fun import_time_ram_and_size() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val tmp = File.createTempFile("hafez", ".json.gz")
        val src = HafezSqlite.open(file.absolutePath)

        System.gc(); Thread.sleep(300)
        val base = usedMb()
        var peak = base
        // عيّنة كل ٢٠ مللي من thread تاني — الرقم اللي بيتقاس بعد ما الشغل يخلص مش بيمسك القمة.
        val sampling = java.util.concurrent.atomic.AtomicBoolean(true)
        val sampler = Thread {
            while (sampling.get()) {
                val u = usedMb()
                if (u > peak) peak = u
                try { Thread.sleep(20) } catch (e: InterruptedException) {}
            }
        }
        sampler.isDaemon = true
        sampler.start()
        val t0 = System.currentTimeMillis()
        val plan = Hafez.convert(src, tmp)
        val t1 = System.currentTimeMillis()
        val stats = s.importHafez(HafezSqlite.open(file.absolutePath), tmp)
        val t2 = System.currentTimeMillis()
        sampling.set(false)
        sampler.join(500)

        val live = ctx.getDatabasePath("almandoub-native.db")
        val dbMb = live.length() / 1024.0 / 1024.0
        println("== الزمن: تحويل ${(t1 - t0)} مللي · دخول ${(t2 - t1)} مللي · إجمالي ${(t2 - t0)} مللي")
        println("== الرام: قبل ${"%.1f".format(base)} ميجا · أعلى ${"%.1f".format(peak)} ميجا · فرق ${"%.1f".format(peak - base)} ميجا")
        println("== القاعدة بعد الاستيراد: ${"%.1f".format(dbMb)} ميجا · ملف المرحلة المؤقت: ${tmp.length() / 1024} كيلو")
        println("== المستندات: ${plan.invoices} فاتورة · ${plan.payments} سند · ${stats.items} بند · ${plan.parties} طرف")
    }
}
