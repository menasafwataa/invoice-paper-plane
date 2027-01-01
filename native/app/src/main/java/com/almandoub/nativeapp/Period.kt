package com.almandoub.nativeapp

import java.time.LocalDate
import java.time.temporal.TemporalAdjusters

/**
 * **الفترة**: مرة واحدة فوق شاشة التقارير، وبتنطبق على كل تقرير بيتفتح منها.
 *
 * الاختصارات اللي مينا طلبها: النهاردة · الأسبوع · الشهر · السنة · من/إلى. الأسبوع يبدأ
 * السبت (عرف المحل في مصر)، والفترة كلها بتتقاس بـISO واليوم بتاع القاهرة.
 */
data class Period(val from: String, val to: String, val label: String) {

    companion object {

        private fun day(anchor: String): LocalDate = try {
            LocalDate.parse(anchor)
        } catch (e: Throwable) {
            LocalDate.now(BackupStore.CAIRO)
        }

        fun today(anchor: String): Period {
            val d = day(anchor)
            return Period(d.toString(), d.toString(), "النهاردة " + dateText(d.toString()))
        }

        /** الأسبوع: من السبت اللي قبله (أو هو) لحد النهاردة. */
        fun week(anchor: String): Period {
            val d = day(anchor)
            val back = (d.dayOfWeek.value % 7 + 1) % 7
            val start = d.minusDays(back.toLong())
            return Period(start.toString(), d.toString(), "الأسبوع من " + dateText(start.toString()))
        }

        fun month(anchor: String): Period {
            val d = day(anchor)
            return Period(d.withDayOfMonth(1).toString(), d.toString(), "شهر " + d.toString().take(7))
        }

        fun year(anchor: String): Period {
            val d = day(anchor)
            return Period(d.with(TemporalAdjusters.firstDayOfYear()).toString(), d.toString(), "سنة " + d.year)
        }

        fun all(anchor: String): Period {
            val d = day(anchor)
            return Period("2000-01-01", d.toString(), "كل الفترة حتى " + dateText(d.toString()))
        }

        fun custom(from: String, to: String): Period {
            val a = day(from).toString()
            val b = day(to).toString()
            val (f, t) = if (a <= b) a to b else b to a
            return Period(f, t, "من " + dateText(f) + " إلى " + dateText(t))
        }
    }
}
