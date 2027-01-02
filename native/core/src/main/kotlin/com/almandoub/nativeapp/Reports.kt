package com.almandoub.nativeapp

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * **التقارير**: كل تقرير في البرنامج بيتحسب هنا، من الجداول اللي الشاشات بتقرا منها —
 * **مصدر واحد للرقم**، والشاشة والورقة الحرارية والورقة A4 بيقروا نفس [Sheet] بالحرف.
 *
 * قواعد ثابتة:
 * - الفترة بتتقاس بـ`cairo_day` (نفس مفتاح `totals` و`itemReport`)، والمستند المكرر (`kept = 0`) مش بيتحسب.
 * - كل رقم بيتقرّب لقرشين **قبل** ما يدخل في أي طرح، فالحساب اللي على الورق بيقفل بالقرش.
 * - التكلفة من `unit_cost` المسجّل على بند المستند، مش من كارت الصنف النهاردة — فتغيير سعر شراء
 *   ما بيغيّرش ربح فترة قديمة. والبند اللي من غير تكلفة بيتعدّ ويظهر، ما بيتخمّش.
 * - مفيش أي كتابة هنا: كل الدوال قراءة بس.
 */
object Reports {

    enum class Kind(val title: String) {
        PROFIT("تقرير المبيعات والأرباح"),
        BY_CUSTOMER("المبيعات حسب العميل"),
        BY_REP("المبيعات حسب مندوب المبيعات"),
        BY_EMPLOYEE("المبيعات حسب الموظف"),
        PRODUCTS_DAY("مبيعات المنتجات — يومي"),
        PRODUCTS_WEEK("مبيعات المنتجات — أسبوعي"),
        PRODUCTS_MONTH("مبيعات المنتجات — شهري"),
        PRODUCTS_YEAR("مبيعات المنتجات — سنوي"),
        INVOICES("الفواتير حسب المدة"),
        BY_SUPPLIER("المشتريات حسب المورد"),
        TAX("تقرير الضريبة"),
        AGING("أعمار الديون"),
        /** **العملاء اللي عليهم فلوس** — اللي بيحصّل بيه كل يوم. */
        DEBTORS("العملاء اللي عليهم فلوس"),
    }

    enum class Tone { NORMAL, GOOD, BAD }

    /** سطر في ملخص التقرير: اسم ورقم. */
    data class Line(val label: String, val value: String, val strong: Boolean = false, val tone: Tone = Tone.NORMAL)

    /** جدول في التقرير: عنوان وأعمدة وصفوف. */
    data class Block(
        val title: String,
        val headers: List<String>,
        val rows: List<List<String>>,
        val note: String? = null,
    )

    /**
     * **التقرير كامل**: عنوانه وفترته وتاريخ طباعته وملخصه وجداوله. الشاشة والورق بيقروا منه،
     * فمستحيل رقم يختلف بينهم.
     */
    data class Sheet(
        val kind: Kind,
        val title: String,
        val from: String,
        val to: String,
        val printedAt: String,
        val summary: List<Line>,
        val blocks: List<Block>,
        val note: String,
        /**
         * **بنود من غير تكلفة مسجّلة** في التقرير (تقرير الأرباح بس). الرقم بيتحسب مع التقرير
         * نفسه، فالشاشة ما بتحتاجش تعيد التقرير كله عشان رقم واحد (كان نداء تاني كامل،
         * ~١ ثانية على ٣٠٠ ألف بند).
         */
        val uncostedLines: Int = 0,
    ) {
        /** «من ٠١-١٢-٢٠٢٦ إلى ٣١-١٢-٢٠٢٦» — الفترة اللي فوق التقرير وعلى الورق. */
        val period: String get() = "من " + dateText(from) + " إلى " + dateText(to)
    }

    private val DAYS = Regex("^\\d{4}-\\d{2}-\\d{2}$")

    private fun marks(n: Int): String = (1..n).joinToString(",") { "?" }

    private fun d(v: Any?): Double = (v as? Number)?.toDouble() ?: 0.0

    private fun i(v: Any?): Int = (v as? Number)?.toInt() ?: 0

    private fun s(v: Any?): String = v as? String ?: ""

    /** تاريخ ووقت الطباعة بلغة مينا: `٠١-٠١-٢٠٢٧ ٠٤:٥٢`. */
    fun stamp(now: Instant, zone: ZoneId = BackupStore.CAIRO): String {
        val z = now.atZone(zone)
        val d = z.toLocalDate()
        return dateText(d.toString()) + " " + String.format(
            java.util.Locale.US, "%02d:%02d", z.hour, z.minute,
        )
    }

    // ------------------------------------------------------------------ الواجهة

    /**
     * التقرير المطلوب لفترة. `today` هو «النهاردة» بتوقيت القاهرة (لأعمار الديون).
     */
    fun sheet(
        db: BackupStore,
        kind: Kind,
        from: String,
        to: String,
        today: String,
        now: Instant = Instant.now(),
    ): Sheet = when (kind) {
        // الأرباح مش بتتحسب من هنا خالص: ليها بوابة وتصريح (شوف `profit`).
        Kind.PROFIT -> error("تقرير الأرباح بيتفتح بالتصريح المدفوع بس — استخدم Reports.profit(db, from, to, now, grant).")
        Kind.BY_CUSTOMER -> byCustomer(db, from, to, now)
        Kind.BY_REP -> byRep(db, from, to, now)
        Kind.BY_EMPLOYEE -> stub(
            Kind.BY_EMPLOYEE, from, to, now,
            "الفواتير مش مربوطة بموظف لحد دلوقتي — التقرير بيتفعّل لما الفاتورة تاخد الموظف اللي عملها.",
        )
        Kind.PRODUCTS_DAY -> products(db, from, to, Granularity.DAY, now)
        Kind.PRODUCTS_WEEK -> products(db, from, to, Granularity.WEEK, now)
        Kind.PRODUCTS_MONTH -> products(db, from, to, Granularity.MONTH, now)
        Kind.PRODUCTS_YEAR -> products(db, from, to, Granularity.YEAR, now)
        Kind.INVOICES -> invoices(db, from, to, now)
        Kind.BY_SUPPLIER -> bySupplier(db, from, to, now)
        Kind.TAX -> tax(db, from, to, now)
        // **أعمار الديون كمان**: ليها بوابة وتصريح، ومش بتتحسب من هنا خالص.
        Kind.AGING -> error("أعمار الديون بتتفتح بالتصريح المدفوع بس — استخدم Reports.aging(db, from, to, today, now, grant).")
        Kind.DEBTORS -> debtors(db, from, to, now)
    }

    private fun stub(kind: Kind, from: String, to: String, now: Instant, note: String): Sheet =
        Sheet(kind, kind.title, from, to, stamp(now), emptyList(), emptyList(), note)

    // ------------------------------------------------------------------ صافي الربح

    private data class Side(val value: Double, val cost: Double, val qty: Double, val uncostedValue: Double, val uncostedLines: Int)

    /** مجموع البنود على جانب واحد (بيع أو مرتجع) — كل الأرقام من `invoice_items` مرة واحدة. */
    private fun side(db: BackupStore, from: String, to: String, types: List<String>): Side {
        val r = db.reportRows(
            """SELECT COALESCE(SUM(t.total),0),
                      COALESCE(SUM(CASE WHEN COALESCE(t.unit_cost,0) > 0 THEN t.qty * t.unit_cost ELSE 0 END),0),
                      -- الكمية المباعة = كل البنود، حتى اللي من غير تكلفة (ده بيع حصل فعلًا).
                      COALESCE(SUM(t.qty * COALESCE(t.unit_factor,1)),0),
                      COALESCE(SUM(CASE WHEN COALESCE(t.unit_cost,0) <= 0 THEN t.total ELSE 0 END),0),
                      COALESCE(SUM(CASE WHEN COALESCE(t.unit_cost,0) <= 0 THEN 1 ELSE 0 END),0)
               FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
               WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day >= ? AND i.cairo_day <= ?
                 AND i.type IN (${marks(types.size)})""",
            listOf(from, to) + types,
        ).firstOrNull()
        return Side(
            value = Money.round2(d(r?.getOrNull(0))),
            cost = Money.round2(d(r?.getOrNull(1))),
            qty = Money.round2(d(r?.getOrNull(2))),
            uncostedValue = Money.round2(d(r?.getOrNull(3))),
            uncostedLines = i(r?.getOrNull(4)),
        )
    }

    /**
     * **تقرير المبيعات والأرباح** (طلب مينا من صور MicroPOS):
     * إجمالي التكلفة · إجمالي المبيعات · الكمية المباعة · إجمالي الأرباح · تكلفة/كمية/ربح المرتجع ·
     * الخصم · المصروفات · **صافي الربح = إجمالي الأرباح − ربح المرتجع − الخصم − المصروفات**.
     *
     * الحساب اليدوي اللي التقرير لازم يطابقه بالقرش (نفسه في `ProfitReportTest`):
     * مبيعات ١٬٠٠٠ تكلفتها ٦٠٠ ⇒ أرباح ٤٠٠. مرتجع ٢٠٠ تكلفته ١٢٠ ⇒ ربح مرتجع ٨٠.
     * خصم ٥٠، مصروفات ٣٠ ⇒ ٤٠٠ − ٨٠ − ٥٠ − ٣٠ = ٢٤٠.
     */
    fun profit(
        db: BackupStore,
        from: String,
        to: String,
        now: Instant = Instant.now(),
        /**
         * **البوابة** (٢ يناير ٢٠٢٧): التقرير الأساسي بقى **مجاني**، فالتصريح اختياري.
         * لو اتبعت تصريح، لازم يكون للأرباح — كده أي مسار مدفوع لسه بيتحقق.
         */
        grant: PaidEntitlement? = null,
    ): Sheet {
        grant?.let { require(it.covers(PaidFeature.PROFIT)) { "التصريح ده مش للأرباح." } }
        val sale = side(db, from, to, listOf("cash_sale", "credit_sale"))
        val ret = side(db, from, to, listOf("sale_return"))
        // **البنود اللي من غير تكلفة مسجّلة بره الربح**: بيعها مش ربح، وبيعها مش تكلفة —
        // بتتعدّ وتظهر في الملاحظة، وربحها ما بيتخمّش.
        val grossProfit = Money.round2(Money.round2(sale.value - sale.uncostedValue) - sale.cost)
        val returnProfit = Money.round2(Money.round2(ret.value - ret.uncostedValue) - ret.cost)
        val discount = Money.round2(
            d(
                db.reportRows(
                    """SELECT COALESCE(SUM(discount),0) FROM invoices
                       WHERE COALESCE(kept,1) = 1 AND cairo_day >= ? AND cairo_day <= ?
                         AND type IN ('cash_sale','credit_sale')""",
                    listOf(from, to),
                ).firstOrNull()?.getOrNull(0),
            ),
        )
        val expenses = db.expenseTotal(from, to)
        val docsInPeriod = d(
            db.reportRows(
                "SELECT COUNT(*) FROM invoices WHERE COALESCE(kept,1) = 1 AND cairo_day >= ? AND cairo_day <= ?",
                listOf(from, to),
            ).firstOrNull()?.getOrNull(0),
        )
        // **مفيش مستندات ولا مصروفات**: التقرير بيقول «مفيش»، ما بيطلّعش صفر كأنه ربح حقيقي.
        if (docsInPeriod == 0.0 && expenses == 0.0) {
            return stub(Kind.PROFIT, from, to, now, "مفيش بيانات في الفترة — مفيش مستندات ولا مصروفات.")
        }
        // **الطرح من الأرقام المقرّبة**: اللي على الورق بيقفل بالقرش، مفيش كسر مخبّي.
        val netProfit = Money.round2(grossProfit - returnProfit - discount - expenses)
        val summary = listOf(
            Line("إجمالي المبيعات", Paper.money(sale.value)),
            Line("إجمالي التكلفة", Paper.money(sale.cost)),
            Line("الكمية المباعة", Paper.qtyText(sale.qty)),
            Line("إجمالي الأرباح", Paper.money(grossProfit), strong = true, tone = Tone.GOOD),
            Line("تكلفة المرتجع", Paper.money(ret.cost)),
            Line("كمية المرتجع", Paper.qtyText(ret.qty)),
            Line("ربح المرتجع", Paper.money(returnProfit)),
            Line("الخصم", Paper.money(discount)),
            Line("المصروفات", Paper.money(expenses)),
            Line(
                "صافي الربح",
                Paper.money(netProfit),
                strong = true,
                tone = if (netProfit < 0) Tone.BAD else Tone.GOOD,
            ),
        )
        val notes = StringBuilder()
        notes.append("صافي الربح = إجمالي الأرباح − ربح المرتجع − الخصم − المصروفات. ")
        notes.append("المبيعات مجموع البنود قبل الخصم، والخصم سطر لوحده. الضريبة مش داخلة في الربح (ليها تقريرها). ")
        if (sale.uncostedLines > 0 || ret.uncostedLines > 0) {
            notes.append(
                "فيه " + (sale.uncostedLines + ret.uncostedLines) + " بند من غير تكلفة مسجّلة " +
                    "(بقيمة " + Paper.money(Money.round2(sale.uncostedValue - ret.uncostedValue)) +
                    ") — البنود دي مستثناة من التكلفة والربح، فالأرباح أقل من الحقيقة بمقدار ربحها. ",
            )
        }
        notes.append("التكلفة من تكلفة البند المسجّلة وقت المستند، مش من كارت الصنف النهاردة.")
        return Sheet(
            Kind.PROFIT, Kind.PROFIT.title, from, to, stamp(now), summary, emptyList(), notes.toString().trim(),
            uncostedLines = sale.uncostedLines + ret.uncostedLines,
        )
    }

    // ------------------------------------------------------------------ حسب العميل

    private fun byCustomer(db: BackupStore, from: String, to: String, now: Instant): Sheet {
        val rows = db.reportRows(
            """SELECT COALESCE(i.party_key, i.party_id, '') AS pid,
                      COALESCE(MAX(i.party_name), MAX(p.name), '') AS nm,
                      COUNT(*) AS docs,
                      COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN i.total ELSE 0 END),0) AS sales,
                      COALESCE(SUM(CASE WHEN i.type = 'sale_return' THEN i.total ELSE 0 END),0) AS rets,
                      COALESCE(MAX(p.balance),0) AS bal,
                      COALESCE((SELECT SUM(-y.voucher_delta) FROM payments y
                                WHERE y.party_key = COALESCE(i.party_key, i.party_id)
                                  AND y.id NOT LIKE 'refund-%'
                                  AND y.cairo_day >= ? AND y.cairo_day <= ?),0) AS paid
               FROM invoices i LEFT JOIN parties p ON p.id = COALESCE(i.party_key, i.party_id)
               WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day >= ? AND i.cairo_day <= ?
                 AND i.type IN ('cash_sale','credit_sale','sale_return')
               GROUP BY pid
               ORDER BY sales DESC LIMIT 300""",
            listOf(from, to, from, to),
        )
        // **مفيش بيانات ≠ صفر**: الفترة الفاضية بتقول «مفيش»، ما بتطلعش أرقام صفر كأنها حقيقة.
        if (rows.isEmpty()) {
            return stub(Kind.BY_CUSTOMER, from, to, now, "مفيش بيانات في الفترة — مفيش عملاء عليهم حركة.")
        }
        // **الإجماليات من الفترة كلها، مش من أول ٣٠٠ صف** (ob-115): القايمة محدودة للعرض،
        // لكن «إجمالي المبيعات» و«المحصّل» و«عدد العملاء» أرقام تقرير — لازم تكون من كل الفترة.
        // نفس شروط استعلام القايمة بالحرف (نفس الفلترة على الشركة والمحتفظ به).
        var totalSales = 0.0
        var totalReturns = 0.0
        var totalPaid = 0.0
        var partyCount = 0
        val agg = db.reportRows(
            """SELECT COUNT(*), COALESCE(SUM(sales),0), COALESCE(SUM(rets),0)
               FROM (SELECT COALESCE(i.party_key, i.party_id) AS pid,
                            SUM(CASE WHEN i.type = 'sale_return' THEN COALESCE(i.total,0) ELSE 0 END) AS rets,
                            SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN COALESCE(i.total,0) ELSE 0 END) AS sales
                     FROM invoices i
                     WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day >= ? AND i.cairo_day <= ?
                       AND i.type IN ('cash_sale','credit_sale','sale_return')
                     GROUP BY pid)""",
            listOf(from, to),
        ).firstOrNull()
        if (agg != null) {
            partyCount = i(agg.getOrNull(0))
            totalSales = Money.round2(d(agg.getOrNull(1)))
            totalReturns = Money.round2(d(agg.getOrNull(2)))
        }
        // **المحصّل**: نفس حساب عمود «المدفوع» في القايمة، بس لكل أطراف الفترة.
        totalPaid = Money.round2(
            db.reportRows(
                """SELECT COALESCE(SUM(-y.voucher_delta),0) FROM payments y
                   WHERE y.id NOT LIKE 'refund-%' AND y.cairo_day >= ? AND y.cairo_day <= ?
                     AND y.party_key IN (SELECT COALESCE(i.party_key, i.party_id) FROM invoices i
                                         WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day >= ? AND i.cairo_day <= ?
                                           AND i.type IN ('cash_sale','credit_sale','sale_return'))""",
                listOf(from, to, from, to),
            ).firstOrNull()?.getOrNull(0).let { d(it) },
        )
        val out = ArrayList<List<String>>(rows.size)
        for (r in rows) {
            val sales = Money.round2(d(r.getOrNull(3)))
            val rets = Money.round2(d(r.getOrNull(4)))
            val paid = Money.round2(d(r.getOrNull(6)))
            out.add(
                listOf(
                    s(r.getOrNull(1)),
                    i(r.getOrNull(2)).toString(),
                    Paper.money(sales),
                    Paper.money(rets),
                    Paper.money(Money.round2(sales - rets)),
                    Paper.money(paid),
                    Paper.money(d(r.getOrNull(5))),
                ),
            )
        }
        val summary = listOf(
            Line("إجمالي المبيعات", Paper.money(Money.round2(totalSales))),
            Line("المرتجعات", Paper.money(Money.round2(totalReturns))),
            Line("الصافي", Paper.money(Money.round2(totalSales - totalReturns)), strong = true),
            Line("المحصّل من العملاء", Paper.money(Money.round2(totalPaid))),
            Line("عدد العملاء", partyCount.toString()),
        )
        return Sheet(
            Kind.BY_CUSTOMER, Kind.BY_CUSTOMER.title, from, to, stamp(now), summary,
            listOf(
                Block(
                    "العملاء",
                    listOf("العميل", "مستندات", "مبيعات", "مرتجع", "صافي", "محصّل", "الرصيد الحالي"),
                    out,
                    "الرصيد الحالي هو رصيد العميل النهاردة من الحسابات، مش رصيد آخر مستند في الفترة.",
                ),
            ),
            if (rows.size >= 300) "أول ٣٠٠ عميل بالبيع — الأقل مش معروض." else "",
        )
    }

    // ------------------------------------------------------------------ حسب المندوب

    private fun byRep(db: BackupStore, from: String, to: String, now: Instant): Sheet {
        if (!db.hasRepColumn()) {
            return stub(
                Kind.BY_REP, from, to, now,
                "الفاتورة مفيهاش مندوب لسه — التقرير بيتفعّل لما #547 (عمود مندوب على الفاتورة) يدخل.",
            )
        }
        val rows = db.reportRows(
            """SELECT COALESCE(NULLIF(rep_name,''), NULLIF(rep_id,''), 'من غير مندوب') AS rep,
                      COUNT(*),
                      COALESCE(SUM(CASE WHEN type IN ('cash_sale','credit_sale') THEN total ELSE 0 END),0),
                      COALESCE(SUM(CASE WHEN type = 'sale_return' THEN total ELSE 0 END),0),
                      COALESCE(SUM(CASE WHEN type = 'cash_sale' THEN total ELSE 0 END),0),
                      COALESCE(SUM(CASE WHEN type = 'credit_sale' THEN total ELSE 0 END),0)
               FROM invoices
               WHERE COALESCE(kept,1) = 1 AND cairo_day >= ? AND cairo_day <= ?
                 AND type IN ('cash_sale','credit_sale','sale_return')
               GROUP BY rep ORDER BY 3 DESC""",
            listOf(from, to),
        )
        // **مفيش فواتير في الفترة**: التقرير بيقول كده — مش بيطلّع صفر كأنه رقم حقيقي.
        if (rows.isEmpty()) {
            return stub(Kind.BY_REP, from, to, now, "مفيش فواتير في الفترة — مفيش مندوبين يتحسبوا.")
        }
        var sales = 0.0
        var rets = 0.0
        val out = rows.map { r ->
            val sv = Money.round2(d(r.getOrNull(2)))
            val rv = Money.round2(d(r.getOrNull(3)))
            sales += sv
            rets += rv
            listOf(
                s(r.getOrNull(0)),
                i(r.getOrNull(1)).toString(),
                Paper.money(sv),
                Paper.money(rv),
                Paper.money(Money.round2(sv - rv)),
                Paper.money(d(r.getOrNull(4))),
                Paper.money(d(r.getOrNull(5))),
            )
        }
        return Sheet(
            Kind.BY_REP, Kind.BY_REP.title, from, to, stamp(now),
            listOf(
                Line("إجمالي المبيعات", Paper.money(Money.round2(sales))),
                Line("المرتجعات", Paper.money(Money.round2(rets))),
                Line("الصافي", Paper.money(Money.round2(sales - rets)), strong = true),
                Line("عدد المناديب", out.size.toString()),
            ),
            listOf(
                Block(
                    "المناديب",
                    listOf("المندوب", "مستندات", "مبيعات", "مرتجع", "صافي", "نقدي", "آجل"),
                    out,
                    null,
                ),
            ),
            "",
        )
    }

    // ------------------------------------------------------------------ المنتجات بالمدة

    enum class Granularity { DAY, WEEK, MONTH, YEAR }

    /** مجاميع صنف/مدة: كمية وبيع وتكلفة. */
    private class Acc {
        var qty: Double = 0.0
        var sales: Double = 0.0
        var cost: Double = 0.0
    }

    private fun bucketKey(day: String, g: Granularity): String = when (g) {
        Granularity.DAY -> day
        Granularity.WEEK -> try {
            // أسبوع يبدأ السبت — عُرف المحل في مصر.
            val d = LocalDate.parse(day)
            val back = (d.dayOfWeek.value % 7 + 1) % 7  // SAT=6 ⇒ 0 رجوع
            d.minusDays(back.toLong()).toString()
        } catch (e: Throwable) {
            day
        }
        Granularity.MONTH -> if (day.length >= 7) day.substring(0, 7) else day
        Granularity.YEAR -> if (day.length >= 4) day.substring(0, 4) else day
    }

    private fun bucketLabel(key: String, g: Granularity): String = when (g) {
        Granularity.DAY -> dateText(key)
        Granularity.WEEK -> "أسبوع " + dateText(key)
        Granularity.MONTH -> if (key.length >= 7) "\u2066" + key.substring(5, 7) + "-" + key.substring(0, 4) + "\u2069" else key
        Granularity.YEAR -> key
    }

    private fun products(db: BackupStore, from: String, to: String, g: Granularity, now: Instant): Sheet {
        val rows = if (db.dailyProductsReady() && !db.dailyProductStale(from, to)) db.dailyProductRows(from, to) else db.reportRows(
            """SELECT i.cairo_day, COALESCE(t.product_id,''),
                      COALESCE(MAX(p.name), MAX(t.product_name), ''),
                      COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale')
                                        THEN t.qty * COALESCE(t.unit_factor,1)
                                        WHEN i.type = 'sale_return' THEN -t.qty * COALESCE(t.unit_factor,1)
                                        ELSE 0 END),0),
                      COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN t.total
                                        WHEN i.type = 'sale_return' THEN -t.total ELSE 0 END),0),
                      COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN t.qty * COALESCE(t.unit_cost,0)
                                        WHEN i.type = 'sale_return' THEN -t.qty * COALESCE(t.unit_cost,0)
                                        ELSE 0 END),0)
               FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
               LEFT JOIN products p ON p.id = t.product_id
               WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day >= ? AND i.cairo_day <= ?
                 AND i.type IN ('cash_sale','credit_sale','sale_return')
               GROUP BY i.cairo_day, COALESCE(t.product_id,'')""",
            listOf(from, to),
        )
        // **مفيش بيانات ≠ صفر**: الفترة الفاضية بتقول «مفيش»، ما بتطلعش أرقام صفر كأنها حقيقة.
        if (rows.isEmpty()) {
            return stub(if (g == Granularity.DAY) Kind.PRODUCTS_DAY else if (g == Granularity.WEEK) Kind.PRODUCTS_WEEK else if (g == Granularity.MONTH) Kind.PRODUCTS_MONTH else Kind.PRODUCTS_YEAR,
                from, to, now, "مفيش مبيعات في الفترة — مفيش أصناف تتحسب.")
        }
        // بكت لكل مدة، وجوه كل بكت الصنف.
        val buckets = LinkedHashMap<String, LinkedHashMap<String, Acc>>()
        val byProduct = LinkedHashMap<String, Acc>()
        val productName = HashMap<String, String>()
        for (r in rows) {
            val day = s(r.getOrNull(0))
            if (!DAYS.matches(day)) continue
            val pid = s(r.getOrNull(1))
            val name = s(r.getOrNull(2))
            if (pid.isNotEmpty() && name.isNotBlank()) productName.putIfAbsent(pid, name)
            val key = bucketKey(day, g)
            val inner = buckets.getOrPut(key) { LinkedHashMap() }
            val a = inner.getOrPut(pid) { Acc() }
            a.qty += d(r.getOrNull(3))
            a.sales += d(r.getOrNull(4))
            a.cost += d(r.getOrNull(5))
            val pa = byProduct.getOrPut(pid) { Acc() }
            pa.qty += d(r.getOrNull(3))
            pa.sales += d(r.getOrNull(4))
            pa.cost += d(r.getOrNull(5))
        }
        val keys = buckets.keys.sorted()
        var totQty = 0.0
        var totSales = 0.0
        var totCost = 0.0
        val bucketRows = keys.map { k ->
            var q = 0.0
            var sv = 0.0
            var c = 0.0
            for (a in buckets[k]!!.values) {
                q += a.qty
                sv += a.sales
                c += a.cost
            }
            totQty += q
            totSales += sv
            totCost += c
            listOf(
                bucketLabel(k, g),
                Paper.qtyText(Money.round2(q)),
                Paper.money(Money.round2(sv)),
                Paper.money(Money.round2(c)),
                Paper.money(Money.round2(sv - c)),
            )
        }
        val top = byProduct.entries
            .sortedByDescending { it.value.sales }
            .take(30)
            .map { e ->
                listOf(
                    productName[e.key] ?: (if (e.key.isEmpty()) "من غير صنف" else e.key.take(8)),
                    Paper.qtyText(Money.round2(e.value.qty)),
                    Paper.money(Money.round2(e.value.sales)),
                    Paper.money(Money.round2(e.value.cost)),
                    Paper.money(Money.round2(e.value.sales - e.value.cost)),
                )
            }
        val summary = listOf(
            Line("إجمالي المبيعات", Paper.money(Money.round2(totSales)), strong = true),
            Line("إجمالي التكلفة", Paper.money(Money.round2(totCost))),
            Line("إجمالي الأرباح", Paper.money(Money.round2(totSales - totCost)), strong = true, tone = Tone.GOOD),
            Line("الكمية المباعة", Paper.qtyText(Money.round2(totQty))),
            Line("عدد " + when (g) {
                Granularity.DAY -> "الأيام"
                Granularity.WEEK -> "الأسابيع"
                Granularity.MONTH -> "الشهور"
                Granularity.YEAR -> "السنين"
            }, bucketRows.size.toString()),
        )
        return Sheet(
            g.let {
                when (it) {
                    Granularity.DAY -> Kind.PRODUCTS_DAY
                    Granularity.WEEK -> Kind.PRODUCTS_WEEK
                    Granularity.MONTH -> Kind.PRODUCTS_MONTH
                    Granularity.YEAR -> Kind.PRODUCTS_YEAR
                }
            },
            when (g) {
                Granularity.DAY -> Kind.PRODUCTS_DAY
                Granularity.WEEK -> Kind.PRODUCTS_WEEK
                Granularity.MONTH -> Kind.PRODUCTS_MONTH
                Granularity.YEAR -> Kind.PRODUCTS_YEAR
            }.title,
            from, to, stamp(now), summary,
            listOf(
                Block("المجاميع بالمدة", listOf("المدة", "كمية", "مبيعات", "تكلفة", "ربح"), bucketRows, null),
                Block("أعلى ٣٠ صنف", listOf("الصنف", "كمية", "مبيعات", "تكلفة", "ربح"), top, "المرتجع بينزل من الكمية والبيع والتكلفة — الصافي هو اللي معروض."),
            ),
            "المبيعات والكمية والتكلفة من بنود المستندات، والربح = البيع − التكلفة المسجّلة على البند.",
        )
    }

    // ------------------------------------------------------------------ الفواتير

    private fun invoices(db: BackupStore, from: String, to: String, now: Instant): Sheet {
        val rows = db.reportRows(
            """SELECT COALESCE(number,''), COALESCE(cairo_day,''), COALESCE(type,''),
                      COALESCE(party_name,''), COALESCE(total,0), COALESCE(paid,0)
               FROM invoices
               WHERE COALESCE(kept,1) = 1 AND cairo_day >= ? AND cairo_day <= ?
               ORDER BY cairo_day DESC, COALESCE(number_tail,0) DESC LIMIT 300""",
            listOf(from, to),
        )
        // **مفيش بيانات ≠ صفر**: الفترة الفاضية بتقول «مفيش»، ما بتطلعش أرقام صفر كأنها حقيقة.
        if (rows.isEmpty()) {
            return stub(Kind.INVOICES, from, to, now, "مفيش مستندات في الفترة.")
        }
        // **المجاميع والعدد من الفترة كلها** (ob-115): القايمة ٣٠٠ صف للعرض، لكن «عدد المستندات»
        // ومجموع كل نوع أرقام تقرير — كانت بتتحسب من الـ٣٠٠ الأول، فكانت بتقول ٣٠٠ بالكتير.
        val counts = LinkedHashMap<String, Int>()
        val totals = LinkedHashMap<String, Double>()
        var documentCount = 0
        for (a in db.reportRows(
            """SELECT COALESCE(type,''), COUNT(*), COALESCE(SUM(COALESCE(total,0)),0)
               FROM invoices
               WHERE COALESCE(kept,1) = 1 AND cairo_day >= ? AND cairo_day <= ?
               GROUP BY COALESCE(type,'')""",
            listOf(from, to),
        )) {
            val type = s(a.getOrNull(0))
            val n = i(a.getOrNull(1))
            counts[type] = n
            totals[type] = Money.round2(d(a.getOrNull(2)))
            documentCount += n
        }
        val out = rows.map { r ->
            val type = s(r.getOrNull(2))
            val total = Money.round2(d(r.getOrNull(4)))
            listOf(
                if (s(r.getOrNull(0)).isBlank()) "—" else s(r.getOrNull(0)),
                dateText(s(r.getOrNull(1))),
                Paper.typeLabel(type),
                s(r.getOrNull(3)),
                Paper.money(total),
                Paper.money(Money.round2(d(r.getOrNull(5)))),
            )
        }
        val summary = ArrayList<Line>()
        for ((type, n) in counts) {
            summary.add(Line(Paper.typeLabel(type) + " (" + n + ")", Paper.money(totals[type] ?: 0.0)))
        }
        summary.add(Line("عدد المستندات", documentCount.toString(), strong = true))
        return Sheet(
            Kind.INVOICES, Kind.INVOICES.title, from, to, stamp(now), summary,
            listOf(
                Block(
                    "المستندات",
                    listOf("الرقم", "التاريخ", "النوع", "الطرف", "الإجمالي", "المدفوع"),
                    out,
                    null,
                ),
            ),
            if (rows.size >= 300) "أول ٣٠٠ مستند في الفترة — الأقدم مش معروض." else "",
        )
    }

    // ------------------------------------------------------------------ المشتريات حسب المورد

    private fun bySupplier(db: BackupStore, from: String, to: String, now: Instant): Sheet {
        val rows = db.reportRows(
            """SELECT COALESCE(i.party_key, i.party_id, '') AS pid,
                      COALESCE(MAX(i.party_name), MAX(p.name), '') AS nm,
                      COUNT(*),
                      COALESCE(SUM(CASE WHEN i.type = 'purchase' THEN i.total ELSE 0 END),0),
                      COALESCE(SUM(CASE WHEN i.type = 'purchase_return' THEN i.total ELSE 0 END),0),
                      COALESCE(SUM(CASE WHEN i.type = 'purchase' THEN COALESCE(i.paid,0) ELSE 0 END),0),
                      COALESCE(MAX(p.balance),0)
               FROM invoices i LEFT JOIN parties p ON p.id = COALESCE(i.party_key, i.party_id)
               WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day >= ? AND i.cairo_day <= ?
                 AND i.type IN ('purchase','purchase_return')
               GROUP BY pid ORDER BY 4 DESC""",
            listOf(from, to),
        )
        // **مفيش بيانات ≠ صفر**: الفترة الفاضية بتقول «مفيش»، ما بتطلعش أرقام صفر كأنها حقيقة.
        if (rows.isEmpty()) {
            return stub(Kind.BY_SUPPLIER, from, to, now, "مفيش مشتريات في الفترة.")
        }
        var purchases = 0.0
        var returns = 0.0
        var paid = 0.0
        val out = rows.map { r ->
            val pv = Money.round2(d(r.getOrNull(3)))
            val rv = Money.round2(d(r.getOrNull(4)))
            purchases += pv
            returns += rv
            paid += Money.round2(d(r.getOrNull(5)))
            listOf(
                s(r.getOrNull(1)),
                i(r.getOrNull(2)).toString(),
                Paper.money(pv),
                Paper.money(rv),
                Paper.money(Money.round2(pv - rv)),
                Paper.money(d(r.getOrNull(5))),
                Paper.money(d(r.getOrNull(6))),
            )
        }
        return Sheet(
            Kind.BY_SUPPLIER, Kind.BY_SUPPLIER.title, from, to, stamp(now),
            listOf(
                Line("إجمالي المشتريات", Paper.money(Money.round2(purchases))),
                Line("مرتجع المشتريات", Paper.money(Money.round2(returns))),
                Line("الصافي", Paper.money(Money.round2(purchases - returns)), strong = true),
                Line("المدفوع للموردين", Paper.money(Money.round2(paid))),
                Line("عدد الموردين", out.size.toString()),
            ),
            listOf(
                Block(
                    "الموردين",
                    listOf("المورد", "مستندات", "مشتريات", "مرتجع", "صافي", "مدفوع", "الرصيد الحالي"),
                    out,
                    "الرصيد الحالي هو رصيد المورد النهاردة من الحسابات.",
                ),
            ),
            "",
        )
    }

    // ------------------------------------------------------------------ الضريبة

    /**
     * **تقرير الضريبة**: ضريبة البيع − ضريبة المرتجع − ضريبة المشتريات.
     * الضريبة بتتقرا من سطور الإضافات المسماة «ضريبة» أو «tax» في كل مستند — نفس `taxOnInvoice`.
     */
    fun tax(db: BackupStore, from: String, to: String, now: Instant = Instant.now()): Sheet {
        val rows = db.reportRows(
            """SELECT COALESCE(number,''), COALESCE(cairo_day,''), COALESCE(type,''),
                      COALESCE(party_name,''), COALESCE(total,0), COALESCE(extra_charges_raw,''),
                      COALESCE(tax_amount,0)
               FROM invoices
               WHERE COALESCE(kept,1) = 1 AND cairo_day >= ? AND cairo_day <= ?
                 AND type IN ('cash_sale','credit_sale','sale_return','purchase','purchase_return')
               ORDER BY cairo_day DESC LIMIT 2000""",
            listOf(from, to),
        )
        // **مفيش مستندات ≠ ضريبة صفر**: الفترة الفاضية بتقول «مفيش».
        if (rows.isEmpty()) {
            return stub(Kind.TAX, from, to, now, "مفيش بيانات في الفترة — مفيش مستندات عليها ضريبة.")
        }
        // **الصافي الضريبي من الفترة كلها** (ob-115): الاستعلام فوق محدود بـ٢٠٠٠ للعرض، لكن
        // الإجمالي كان بيتجمع من الصفوف دي بس ⇒ على ١٣ ألف مستند الصافي يطلع أقل من الحقيقة
        // ومحدش بيقوله. الرقم المخزّن (`tax_amount`) بيتجمع في SQL، والفواتير القديمة اللي
        // ضريبتها سطر إضافة (عددها صغير) بتتحسب في الكود.
        var saleTax = 0.0
        var returnTax = 0.0
        var purchaseTax = 0.0
        for (a in db.reportRows(
            """SELECT COALESCE(type,''),
                      COALESCE(SUM(CASE WHEN COALESCE(tax_amount,0) > 0.004 THEN tax_amount ELSE 0 END),0)
               FROM invoices
               WHERE COALESCE(kept,1) = 1 AND cairo_day >= ? AND cairo_day <= ?
                 AND type IN ('cash_sale','credit_sale','sale_return','purchase','purchase_return')
               GROUP BY COALESCE(type,'')""",
            listOf(from, to),
        )) {
            val t = Money.round2(d(a.getOrNull(1)))
            when (s(a.getOrNull(0))) {
                "cash_sale", "credit_sale" -> saleTax += t
                "sale_return" -> returnTax += t
                else -> purchaseTax += t
            }
        }
        for (a in db.reportRows(
            """SELECT COALESCE(type,''), COALESCE(extra_charges_raw,'')
               FROM invoices
               WHERE COALESCE(kept,1) = 1 AND cairo_day >= ? AND cairo_day <= ?
                 AND type IN ('cash_sale','credit_sale','sale_return','purchase','purchase_return')
                 AND COALESCE(tax_amount,0) <= 0.004 AND COALESCE(extra_charges_raw,'') <> ''""",
            listOf(from, to),
        )) {
            val t = taxOnInvoice(s(a.getOrNull(1)))
            if (t == 0.0) continue
            when (s(a.getOrNull(0))) {
                "cash_sale", "credit_sale" -> saleTax += t
                "sale_return" -> returnTax += t
                else -> purchaseTax += t
            }
        }
        val detail = ArrayList<List<String>>()
        for (r in rows) {
            val type = s(r.getOrNull(2))
            // **العمود الأول** (`tax_amount`) وبعده سطور الإضافات للفواتير القديمة.
            val t = taxOfDocument(d(r.getOrNull(6)), s(r.getOrNull(5)))
            if (t == 0.0) continue
            detail.add(
                listOf(
                    if (s(r.getOrNull(0)).isBlank()) "—" else s(r.getOrNull(0)),
                    dateText(s(r.getOrNull(1))),
                    Paper.typeLabel(type),
                    s(r.getOrNull(3)),
                    Paper.money(Money.round2(d(r.getOrNull(4)))),
                    Paper.money(t),
                ),
            )
        }
        val net = Money.round2(Money.round2(saleTax) - Money.round2(returnTax) - Money.round2(purchaseTax))
        return Sheet(
            Kind.TAX, Kind.TAX.title, from, to, stamp(now),
            listOf(
                Line("ضريبة البيع", Paper.money(Money.round2(saleTax))),
                Line("ضريبة المرتجع", Paper.money(Money.round2(returnTax))),
                Line("ضريبة المشتريات", Paper.money(Money.round2(purchaseTax))),
                Line("الصافي", Paper.money(net), strong = true, tone = if (net < 0) Tone.BAD else Tone.NORMAL),
            ),
            listOf(
                Block(
                    "المستندات اللي عليها ضريبة",
                    listOf("الرقم", "التاريخ", "النوع", "الطرف", "الإجمالي", "الضريبة"),
                    detail.take(300),
                    "الضريبة بتتقرا من خانة الضريبة على المستند، والفواتير القديمة اللي ضريبتها سطر إضافة بتتحسب من السطر.",
                ),
            ),
            if (detail.size > 300) "أول ٣٠٠ مستند عليهم ضريبة." else "",
        )
    }

    // ------------------------------------------------------------------ أعمار الديون

    /** شريحة عمر الدين بالأيام. */
    enum class Age(val label: String) { D30("٠–٣٠"), D60("٣١–٦٠"), D90("٦١–٩٠"), OVER("أكتر من ٩٠") }

    private fun ageOf(days: Long): Age = when {
        days <= 30 -> Age.D30
        days <= 60 -> Age.D60
        days <= 90 -> Age.D90
        else -> Age.OVER
    }

    /**
     * **أعمار الديون**: الفلوس اللي لسه على العملاء (والموردين) متقسّمة على عمر المستند —
     * ٣٠ · ٦٠ · ٩٠ · أكتر. المتبقي على المستند هو `remaining` اللي الأرصدة بتقراه، ولو مش محسوب
     * بنقرا `الإجمالي − المدفوع`. المرتجع مش دين، فمش داخل.
     */
    /**
     * **العملاء اللي عليهم فلوس** (#120): كل عميل رصيده أكبر من صفر، الأكبر الأول.
     * الإجمالي بيتجمع من نفس الصفوف اللي بتتعرض — فمجموع الصفوف = الإجمالي بالقرش.
     */
    fun debtors(
        db: BackupStore,
        from: String,
        to: String,
        now: Instant = Instant.now(),
    ): Sheet {
        val list = db.pagePartiesFiltered(
            0, 200000,
            BackupStore.PartyFilter(kind = "customer", balance = "debtor", sort = "balance_desc"),
        )
        if (list.isEmpty()) {
            return stub(Kind.DEBTORS, from, to, now, "مفيش عملاء عليهم فلوس دلوقتي.")
        }
        // الإجمالي من نفس الصفوف المقرّبة اللي بتتعرض — عشان مجموع الصفوف = الإجمالي بالقرش
        val shown = list.map { Money.round2(it.balance) }
        val total = Money.round2(shown.sum())
        val rows = list.mapIndexed { i, it ->
            listOf(it.name, Paper.money(shown[i]), it.phone?.takeIf { p -> p.isNotBlank() } ?: "—")
        }
        val summary = listOf(
            Line("عدد العملاء", list.size.toString()),
            Line("إجمالي المستحق على العملاء", Paper.money(total), strong = true, tone = Tone.BAD),
        )
        return Sheet(
            Kind.DEBTORS, Kind.DEBTORS.title, from, to, stamp(now), summary,
            listOf(Block("العملاء اللي عليهم فلوس", listOf("العميل", "المستحق", "التليفون"), rows, null)),
            "الرصيد = كل مستندات العميل − كل سنداته، من نفس حساب شاشة الأطراف. " +
                "العملاء اللي رصيدهم صفر أو ليهم فلوس مش في القايمة.",
        )
    }

    fun aging(
        db: BackupStore,
        from: String,
        to: String,
        today: String,
        now: Instant = Instant.now(),
        /**
         * **البوابة في الـcore مش في الشاشة** (`D10`، ١ يناير ٢٠٢٧): تقرير الأرباح كان بياخد
         * تصريح هنا، وأعمار الديون كانت البوابة بتاعتها في `ReportScreenActivity` بس. أي مسار
         * تاني للتقرير (تصدير، شاشة جديدة، نداء مباشر) كان بيعدّي من غير ما يسأل.
         */
        grant: PaidEntitlement,
    ): Sheet {
        require(grant.covers(PaidFeature.AGING)) { "أعمار الديون محتاجة تصريح مدفوع للميزة دي." }
        val todayDate = try { LocalDate.parse(today) } catch (e: Throwable) { LocalDate.now(BackupStore.CAIRO) }
        fun derivedRows(side: String): List<List<String>> = db.partyDayRows(from, to, side).map { r ->
            listOf(s(r.getOrNull(0)), s(r.getOrNull(1)), s(r.getOrNull(2)), d(r.getOrNull(3)).toString())
        }

        fun table(types: List<String>): List<List<String>> = if (db.partyDayReady() &&
            !db.partyDayStale(from, to) &&
            (types == listOf("cash_sale", "credit_sale") || types == listOf("purchase"))
        ) {
            derivedRows(if (types == listOf("purchase")) "supplier" else "customer").mapNotNull { r ->
                val day = r[2]
                if (!DAYS.matches(day)) return@mapNotNull null
                val due = r[3].toDoubleOrNull() ?: 0.0
                if (due <= 0.004) return@mapNotNull null
                val days = try {
                    java.time.temporal.ChronoUnit.DAYS.between(LocalDate.parse(day), todayDate)
                } catch (e: Throwable) {
                    0L
                }
                listOf(r[0], r[1], day, due.toString(), ageOf(days).name)
            }
        } else db.reportRows(
            """SELECT COALESCE(i.party_key, i.party_id, ''),
                      COALESCE(i.party_name, p.name, ''),
                      COALESCE(i.cairo_day, ''),
                      COALESCE(i.remaining, -1),
                      COALESCE(i.total, 0),
                      COALESCE(i.paid, 0)
               FROM invoices i LEFT JOIN parties p ON p.id = COALESCE(i.party_key, i.party_id)
               WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day >= ? AND i.cairo_day <= ?
                 AND i.type IN (${marks(types.size)})""",
            listOf(from, to) + types,
        ).mapNotNull { r ->
            val day = s(r.getOrNull(2))
            if (!DAYS.matches(day)) return@mapNotNull null
            // المتبقي المحسوب في القاعدة، ولو مش محسوب: الإجمالي ناقص المدفوع.
            val stored = d(r.getOrNull(3))
            val due = if (stored >= 0.0) stored else Money.round2(Math.max(d(r.getOrNull(4)) - d(r.getOrNull(5)), 0.0))
            if (due <= 0.004) return@mapNotNull null
            val days = try {
                java.time.temporal.ChronoUnit.DAYS.between(LocalDate.parse(day), todayDate)
            } catch (e: Throwable) {
                0L
            }
            listOf(s(r.getOrNull(0)), s(r.getOrNull(1)), day, due.toString(), ageOf(days).name)
        }

        fun build(types: List<String>): Pair<Map<Age, Double>, List<List<String>>> {
            val raw = table(types)
            val perParty = LinkedHashMap<String, DoubleArray>()
            val names = HashMap<String, String>()
            val buckets = HashMap<Age, Double>()
            for (r in raw) {
                val pid = r[0]
                val name = r[1]
                val amount = r[3].toDoubleOrNull() ?: 0.0
                val age = Age.valueOf(r[4])
                names.putIfAbsent(pid, name)
                val arr = perParty.getOrPut(pid) { DoubleArray(5) }
                val idx = age.ordinal
                arr[idx] += amount
                arr[4] += amount
                buckets[age] = Money.round2((buckets[age] ?: 0.0) + amount)
            }
            val rows = perParty.entries
                .sortedByDescending { it.value[4] }
                .take(200)
                .map { e ->
                    val a = e.value
                    listOf(
                        names[e.key] ?: "—",
                        Paper.money(Money.round2(a[Age.D30.ordinal])),
                        Paper.money(Money.round2(a[Age.D60.ordinal])),
                        Paper.money(Money.round2(a[Age.D90.ordinal])),
                        Paper.money(Money.round2(a[Age.OVER.ordinal])),
                        Paper.money(Money.round2(a[4])),
                    )
                }
            return buckets to rows
        }

        val (custBuckets, custRows) = build(listOf("cash_sale", "credit_sale"))
        val (supBuckets, supRows) = build(listOf("purchase"))
        // **مفيش أرصدة مستحقة**: يقول كده بدل جدول فاضي بمجاميع صفر.
        if (custRows.isEmpty() && supRows.isEmpty()) {
            return stub(Kind.AGING, from, to, now, "مفيش أرصدة مستحقة في الفترة — مفيش فواتير عليها باقي.")
        }
        fun total(b: Map<Age, Double>) = Money.round2(b.values.sum())
        val summary = listOf(
            Line("على العملاء — ٠–٣٠", Paper.money(custBuckets[Age.D30] ?: 0.0)),
            Line("على العملاء — ٣١–٦٠", Paper.money(custBuckets[Age.D60] ?: 0.0)),
            Line("على العملاء — ٦١–٩٠", Paper.money(custBuckets[Age.D90] ?: 0.0)),
            Line("على العملاء — أكتر من ٩٠", Paper.money(custBuckets[Age.OVER] ?: 0.0), tone = Tone.BAD),
            Line("إجمالي اللي على العملاء", Paper.money(total(custBuckets)), strong = true),
            Line("للموردين — إجمالي", Paper.money(total(supBuckets))),
        )
        val headers = listOf("الطرف", "٠–٣٠", "٣١–٦٠", "٦١–٩٠", "+٩٠", "الإجمالي")
        return Sheet(
            Kind.AGING, Kind.AGING.title, from, to, stamp(now), summary,
            listOf(
                Block("العملاء", headers, custRows, null),
                Block("الموردين", headers, supRows, null),
            ),
            "العمر محسوب من تاريخ المستند لحد النهاردة (" + dateText(today) + ")، والمبلغ هو اللي لسه " +
                "متبقي على المستند بعد السندات. المرتجعات مش دين.",
        )
    }

    // ------------------------------------------------------------------ الورق

    /**
     * **ورق التقرير**: A4 أو رول ٨٠ مم — نفس الأرقام اللي على الشاشة بالحرف، وفوقهم اسم المحل
     * والفترة وتاريخ ووقت الطباعة.
     */
    fun html(sheet: Sheet, store: String, thermal: Boolean): String {
        val head = StringBuilder()
        head.append("<h1>").append(esc(sheet.title)).append("</h1>")
        if (store.isNotBlank()) head.append("<div class=\"store\">").append(esc(store)).append("</div>")
        head.append("<div class=\"sub\">").append(esc(sheet.period)).append("</div>")
        head.append("<div class=\"sub\">تاريخ الطباعة: ").append(esc(sheet.printedAt)).append("</div>")

        val summary = StringBuilder("<table class=\"sum\">")
        for (l in sheet.summary) {
            val cls = if (l.strong) " class=\"strong\"" else ""
            summary.append("<tr").append(cls).append("><td>").append(esc(l.label)).append("</td><td>")
                .append(esc(l.value)).append("</td></tr>")
        }
        summary.append("</table>")

        val body = StringBuilder()
        for (b in sheet.blocks) {
            if (b.rows.isEmpty()) continue
            body.append("<h2>").append(esc(b.title)).append("</h2><table><tr>")
            for (h in b.headers) body.append("<th>").append(esc(h)).append("</th>")
            body.append("</tr>")
            for (r in b.rows) {
                body.append("<tr>")
                for (c in r) body.append("<td>").append(esc(c)).append("</td>")
                body.append("</tr>")
            }
            body.append("</table>")
            if (!b.note.isNullOrBlank()) body.append("<div class=\"note\">").append(esc(b.note)).append("</div>")
        }

        val css = if (thermal) {
            "@page{size:80mm auto;margin:2mm}body{font-family:sans-serif;font-size:9px;color:#000;margin:0}" +
                "h1{font-size:12px;margin:0 0 1mm 0;text-align:center}.store{font-size:10px;text-align:center}" +
                ".sub{font-size:8px;text-align:center}h2{font-size:10px;margin:2mm 0 1mm 0}" +
                "table{width:100%;border-collapse:collapse}td,th{padding:0.4mm 0.6mm;text-align:right;font-size:8px}" +
                "th{border-bottom:1px solid #000}tr.strong td{font-weight:bold;font-size:10px}" +
                ".note{font-size:7px;margin-top:1mm}"
        } else {
            "@page{size:A4;margin:12mm}body{font-family:sans-serif;font-size:12px;color:#000}" +
                "h1{font-size:18px;margin:0 0 2px 0}.store{font-size:13px;color:#333}" +
                ".sub{font-size:11px;color:#555}h2{font-size:13px;margin:14px 0 4px 0}" +
                "table{width:100%;border-collapse:collapse;margin-top:4px}" +
                "td,th{border-bottom:1px solid #ccc;padding:3px 4px;text-align:right;font-size:11px}" +
                "tr.strong td{font-weight:bold;font-size:13px;border-top:2px solid #000}" +
                ".note{font-size:10px;color:#555;margin-top:6px}"
        }
        return "<!DOCTYPE html><html dir=\"rtl\"><head><meta charset=\"utf-8\"><style>" + css +
            "</style></head><body>" + head + summary + body +
            (if (sheet.note.isBlank()) "" else "<div class=\"note\">" + esc(sheet.note) + "</div>") +
            "</body></html>"
    }

    private fun esc(s: String): String =
        s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
}
