package com.almandoub.nativeapp

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * **بوابة المقاسات**: أي عملية تعدّي **١٠٠٠ مللي** أو الرام تعدّي **٥٠ ميجا** على أي مقاس
 * (عميل · مورد · صنف · فاتورة · سنة) = فشل.
 *
 * القواعد بتبنيها من المولّد (دقايق)، فالتست بيشتغل بس لما `ALMANDOUB_SCALE_DIR`
 * يكون متظبّط على فولدر فيه `<dim>.db`. من غير المتغيّر بيتخطّى بهدوء عشان `:harness:test`
 * يفضل سريع في البناء العادي.
 */
class MillionGateTest {
    @Test
    fun noOperationPassesOneSecond() {
        val dir = System.getenv("ALMANDOUB_SCALE_DIR") ?: return
        if (!File(dir).isDirectory) return
        val failures = gateFailures(dir)
        assertTrue(
            "عملية عدّت الحد على مقاس:\n" + failures.joinToString("\n"),
            failures.isEmpty(),
        )
    }
}
