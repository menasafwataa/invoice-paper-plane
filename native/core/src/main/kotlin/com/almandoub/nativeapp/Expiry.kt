package com.almandoub.nativeapp

import java.time.LocalDate
import java.time.temporal.ChronoUnit

/**
 * **صلاحية الأصناف**: تشغيلات (كل بند شرا بتاريخ انتهاء = تشغيلة)، والصرف **بالأقرب انتهاءً الأول**
 * (FEFO)، وسجل بيقول كل بند بيع صرف من أنهي تاريخ.
 *
 * القاعدة اللي بتحكم الملف ده كلّه: **المصدر واحد وهو المستندات**. التشغيلات بتتقرا من بنود الشرا،
 * والصرف بيتحسب من بنود البيع بترتيب تاريخها — مفيش جدول تاني بيتخزّن فيه رصيد صلاحية،
 * فمستحيل رقمين لنفس الحاجة يتناقضوا. وده اللي بيخلّي تعديل فاتورة شرا أو حذفها يظبط الصلاحيات
 * لوحده: البنود اتغيّرت، والحساب بيتعمل تاني من نفس البنود.
 *
 * - البند اللي **مالوش تاريخ انتهاء** مش داخل في أي حساب هنا، وما بيتأثرش بأي شكل.
 * - الصنف اللي بيتباع من غير شرا (عادي عند مينا) ما بيعملش أي غلط: الكمية اللي ملهاش تشغيلة
 *   بتتعدّ في «من غير تشغيلة» وبتتساب.
 */
object Expiry {

    /** بند شرا بتاريخ انتهاء = تشغيلة. الكمية بوحدات المخزون (الكمية × معامل الوحدة). */
    data class Batch(
        val lineId: String,
        val invoiceId: String,
        /** مفتاح الصنف: معرّفه، أو اسمه لو السطر القديم مالوش معرّف. */
        val productKey: String,
        val productId: String?,
        val productName: String,
        val unit: String?,
        /** YYYY-MM-DD */
        val expiry: String,
        val qty: Double,
        val supplier: String?,
        val createdAt: String,
    )

    /** بند بيع أو مرتجع بيع — بيتصرف من التشغيلات بترتيب تاريخه. */
    data class Sale(
        val lineId: String,
        val invoiceId: String,
        val productKey: String,
        val productName: String,
        val qty: Double,
        val isReturn: Boolean,
        val refInvoiceId: String?,
        val createdAt: String,
        /**
         * **مرتجع شراء**: بينقص من تشغيلات الفاتورة اللي بيرجّع منها الأول (لو مربوطة)،
         * وبعدين الأقرب انتهاءً الأول (قرار ٢ يناير ٢٠٢٧ · ob-113).
         */
        val preferInvoiceId: String? = null,
    )

    /** **سطر الصرف**: البند ده صرف كام من التشغيلة دي. المرتجع بيتكتب بالسالب (بيرجّع). */
    data class Use(
        val saleLineId: String,
        val invoiceId: String,
        val batchLineId: String,
        val expiry: String,
        val qty: Double,
    )

    data class BatchState(
        val batch: Batch,
        val used: Double,
        val uses: List<Use>,
        /** تعديل الجرد على التشغيلة دي (سالب = اقتطاع، موجب = زيادة). */
        val countAdjust: Double = 0.0,
        /** تاريخ الجرد اللي عدّل التشغيلة — بيتعرض جنب الصف في التقرير. */
        val countAt: String? = null,
    ) {
        /** اللي لسه في التشغيلة. */
        val left: Double get() = Money.round2(batch.qty - used + countAdjust)
    }

    data class Ledger(
        val batches: List<BatchState>,
        val uses: List<Use>,
        /** كمية اتباعت من أصناف ليها تشغيلات بس الكمية دي ملهاش تشغيلة (بيع من غير شرا). */
        val withoutBatch: Double,
        /** صفوف جرد ناقصة البيانات (من غير كمية أو من غير تاريخ) — بتتعدّ وما بتتخمّنش. */
        val countsMissingData: Int = 0,
    ) {
        /** اللي الفاتورة دي صرفته من الصلاحيات — ده سجل «البيع صرف من أنهي تاريخ». */
        fun usesFor(invoiceId: String): List<Use> = uses.filter { it.invoiceId == invoiceId }

        /** أقرب تاريخ صلاحية متاح للصنف ده — اللي البيع الجاي هيصرف منه. */
        fun nextExpiry(productId: String?, productName: String): String? =
            batches.asSequence()
                .filter { it.left > 0.0001 && it.batch.productKey == keyOf(productId, productName) }
                .map { it.batch.expiry }
                .minOrNull()
    }

    /** مفتاح الصنف: المعرّف، وإلا الاسم — عشان البنود القديمة اللي من غير معرّف تفضل مربوطة. */
    fun keyOf(productId: String?, productName: String): String =
        if (!productId.isNullOrBlank()) "id:$productId" else "name:" + productName.trim()

    // ------------------------------------------------------------------ الرياضة (بدون قاعدة)

    /**
     * توزيع الصرف على التشغيلات: الأقرب انتهاءً الأول، وكل بند بيع بيسجّل التاريخ اللي صرف منه.
     * المرتجع بيرجّع لنفس التشغيلات اللي الفاتورة الأصلية صرفتها؛ ولو مش مربوطة بفاتورة،
     * بيرجّع لأقرب تشغيلة اتصرف منها.
     */
    fun allocate(batches: List<Batch>, sales: List<Sale>): Ledger {
        val ordered = batches.sortedWith(
            compareBy({ it.productKey }, { it.expiry }, { it.createdAt }, { it.lineId }),
        )
        val byProduct = ordered.groupBy { it.productKey }
        val byLine = ordered.associateBy { it.lineId }
        val used = HashMap<String, Double>()
        val uses = ArrayList<Use>()
        var withoutBatch = 0.0

        fun leftOf(b: Batch): Double = Money.round2(b.qty - (used[b.lineId] ?: 0.0))

        for (s in sales.sortedWith(compareBy({ it.createdAt }, { it.invoiceId }, { it.lineId }))) {
            if (s.qty <= 0.0) continue
            // صنف مالوش أي تشغيلة بتاريخ يبقى ما بيتلمسش خالص.
            val list = byProduct[s.productKey] ?: continue

            if (!s.isReturn) {
                var need = Money.round2(s.qty)
                // **مرتجع الشراء**: نفس تشغيلات الفاتورة اللي بيرجّع منها الأول، وبعدين FEFO.
                val prefer = s.preferInvoiceId
                if (!prefer.isNullOrBlank()) {
                    for (b in list.filter { it.invoiceId == prefer }) {
                        if (need <= 0.0001) break
                        val avail = leftOf(b)
                        if (avail <= 0.0001) continue
                        val take = Money.round2(minOf(avail, need))
                        used[b.lineId] = Money.round2((used[b.lineId] ?: 0.0) + take)
                        uses.add(Use(s.lineId, s.invoiceId, b.lineId, b.expiry, take))
                        need = Money.round2(need - take)
                    }
                }
                for (b in list) {
                    if (need <= 0.0001) break
                    val avail = leftOf(b)
                    if (avail <= 0.0001) continue
                    val take = Money.round2(minOf(avail, need))
                    used[b.lineId] = Money.round2((used[b.lineId] ?: 0.0) + take)
                    uses.add(Use(s.lineId, s.invoiceId, b.lineId, b.expiry, take))
                    need = Money.round2(need - take)
                }
                if (need > 0.0001) withoutBatch = Money.round2(withoutBatch + need)
            } else {
                var give = Money.round2(s.qty)
                // الأولوية: نفس التشغيلات اللي الفاتورة الأصلية صرفتها (بترتيب معاكس).
                val ref = s.refInvoiceId
                val back = if (ref.isNullOrBlank()) {
                    emptyList()
                } else {
                    uses.filter { it.invoiceId == ref && byLine[it.batchLineId]?.productKey == s.productKey }
                        .reversed()
                }
                for (u in back) {
                    if (give <= 0.0001) break
                    val b = byLine[u.batchLineId] ?: continue
                    val already = used[b.lineId] ?: 0.0
                    val take = Money.round2(minOf(give, already))
                    if (take <= 0.0001) continue
                    used[b.lineId] = Money.round2(already - take)
                    uses.add(Use(s.lineId, s.invoiceId, b.lineId, b.expiry, -take))
                    give = Money.round2(give - take)
                }
                // مفيش فاتورة أصلية: يرجّع لأقرب تشغيلة اتصرف منها (اللي البيع كان هياخد منها).
                for (b in list) {
                    if (give <= 0.0001) break
                    val already = used[b.lineId] ?: 0.0
                    if (already <= 0.0001) continue
                    val take = Money.round2(minOf(give, already))
                    used[b.lineId] = Money.round2(already - take)
                    uses.add(Use(s.lineId, s.invoiceId, b.lineId, b.expiry, -take))
                    give = Money.round2(give - take)
                }
                // الباقي (مرتجع أكتر من اللي اتصرف) بيتساب — ما بنخترعش تشغيلة.
            }
        }

        // التجميع مرة واحدة: فلترة السجل لكل تشغيلة لوحدها كانت O(تشغيلات × سطور) — بطيئة على ملف كبير.
        val usesByBatch = uses.groupBy { it.batchLineId }
        val states = ordered.map { b ->
            BatchState(b, Money.round2(used[b.lineId] ?: 0.0), usesByBatch[b.lineId] ?: emptyList())
        }
        return Ledger(states, uses, withoutBatch)
    }

    // ------------------------------------------------------------------ الجرد

    /**
     * أساس جرد: الكمية المعدودة (مطلقة مش فرق) ويوم العدّ (يوم القاهرة)، و**صافي الحركة اللي
     * بعد العدّ** — لأن الجرد أساس **لحظة العدّ** مش أساس النهاردة (عيب ٤١).
     */
    data class CountBaseline(
        val productKey: String,
        val counted: Double,
        val at: String,
        /** صافي اللي اتصرف (بيع + مرتجع شراء) ناقص اللي رجع (مرتجع بيع) **بعد** يوم الجرد. */
        val afterNet: Double = 0.0,
    )

    /**
     * **تسوية الجرد** (٢ يناير ٢٠٢٧ · ob-113): الجرد أساس جديد، مش حركة فرق.
     *
     * - المعدود **أقل** من مجموع التشغيلات ⇒ الاقتطاع من **الأقدم انتهاءً الأول** (اللي بيضيع
     *   أو بيتباع الأول هو الأقدم).
     * - المعدود **أكبر** ⇒ الزيادة على **الأحدث انتهاءً** (بضاعة اتدخلت ومحدش سجّل تشغيلتها،
     *   وما نولّعش إنذار انتهاء على بضاعة جديدة).
     * - التشغيلة اللي اتظبطت بتاخد `countAt` عشان التقرير يقول مصدر الرقم.
     */
    fun reconcile(ledger: Ledger, counts: List<CountBaseline>, missing: Int = 0): Ledger {
        if (counts.isEmpty()) return if (missing == 0) ledger else ledger.copy(countsMissingData = missing)
        // آخر جرد لكل صنف هو الأساس.
        val latest = LinkedHashMap<String, CountBaseline>()
        for (c in counts.sortedBy { it.at }) latest[c.productKey] = c
        val adjust = HashMap<String, Double>()
        val stamp = HashMap<String, String>()
        for ((key, c) in latest) {
            val mine = ledger.batches.filter { it.batch.productKey == key }
            if (mine.isEmpty()) continue
            val left = Money.round2(mine.sumOf { it.left })
            // **الصف الصح** = المعدود ناقص اللي اتحرك بعد يوم العدّ — نفس معنى `qty_on_hand`
            // في كارت الصنف (`recomputeStock`: الكمية + الحركات اللي بعد الجرد).
            val target = Money.round2(c.counted - c.afterNet)
            val diff = Money.round2(target - left)
            if (Math.abs(diff) < 0.0001) continue
            if (diff < 0) {
                var need = -diff
                for (b in mine.sortedWith(compareBy({ it.batch.expiry }, { it.batch.lineId }))) {
                    if (need <= 0.0001) break
                    val avail = b.left
                    if (avail <= 0.0001) continue
                    val take = Money.round2(minOf(avail, need))
                    adjust[b.batch.lineId] = Money.round2((adjust[b.batch.lineId] ?: 0.0) - take)
                    stamp[b.batch.lineId] = c.at
                    need = Money.round2(need - take)
                }
            } else {
                val newest = mine.maxWithOrNull(compareBy({ it.batch.expiry }, { it.batch.lineId })) ?: continue
                adjust[newest.batch.lineId] = Money.round2((adjust[newest.batch.lineId] ?: 0.0) + diff)
                stamp[newest.batch.lineId] = c.at
            }
        }
        val states = ledger.batches.map { b ->
            val a = adjust[b.batch.lineId] ?: 0.0
            if (a == 0.0) b else b.copy(countAdjust = Money.round2(b.countAdjust + a), countAt = stamp[b.batch.lineId] ?: b.countAt)
        }
        return Ledger(states, ledger.uses, ledger.withoutBatch, missing)
    }

    // ------------------------------------------------------------------ التقرير

    data class ReportRow(
        val productName: String,
        val unit: String?,
        /** الكمية اللي لسه في التشغيلة. */
        val left: Double,
        val expiry: String,
        /** سالب = عدّى، صفر = بينتهي النهاردة. */
        val daysLeft: Int,
        val supplier: String?,
        val purchaseInvoiceId: String,
        val purchaseLineId: String,
        /** الجرد اللي عدّل التشغيلة دي (ISO يوم) — التقرير بيعرضه صغير جنب الصف. */
        val adjustedByCount: String? = null,
    )

    data class Bucket(val key: String, val label: String, val rows: List<ReportRow>) {
        val count: Int get() = rows.size
        val qty: Double get() = Money.round2(rows.sumOf { it.left })
    }

    data class Report(val today: String, val buckets: List<Bucket>) {
        val rows: List<ReportRow> get() = buckets.flatMap { it.rows }
        val count: Int get() = rows.size
    }

    /** حدود التقرير: اللي عدّى، واللي فاضله لحد ٣٠ / ٦٠ / ٩٠ يوم. */
    val DEFAULT_BUCKETS = listOf(30, 60, 90)

    /**
     * صفوف التقرير: **الكمية اللي لسه موجودة** في كل تشغيلة، الأقرب انتهاءً الأول.
     * التشغيلة اللي خلصت (اتصرفت كلها) ما بتظهرش — مفيش حاجة تخلص، ومفيش صف بكمية صفر.
     */
    fun report(ledger: Ledger, today: String, days: List<Int> = DEFAULT_BUCKETS): Report {
        val limits = (days.ifEmpty { DEFAULT_BUCKETS }).sorted()
        val max = limits.last()
        val rows = ledger.batches
            .filter { it.left > 0.0001 }
            .map {
                ReportRow(
                    productName = it.batch.productName,
                    unit = it.batch.unit,
                    left = it.left,
                    expiry = it.batch.expiry,
                    daysLeft = daysBetween(today, it.batch.expiry),
                    supplier = it.batch.supplier,
                    purchaseInvoiceId = it.batch.invoiceId,
                    purchaseLineId = it.batch.lineId,
                    adjustedByCount = it.countAt,
                )
            }
            .filter { it.daysLeft <= max }
            .sortedWith(compareBy({ it.daysLeft }, { it.productName }, { it.expiry }))

        val out = ArrayList<Bucket>()
        out.add(Bucket("expired", "منتهي", rows.filter { it.daysLeft < 0 }))
        var from = 0
        for (d in limits) {
            out.add(
                Bucket(
                    "d$d",
                    if (d == limits.first() && limits.size == 1) "فاضل $d يوم" else "من $from إلى $d يوم",
                    rows.filter { it.daysLeft >= from && it.daysLeft <= d && it.daysLeft >= 0 },
                )
            )
            from = d + 1
        }
        return Report(today, out)
    }

    /** أسماء الشرائح لما التقرير بيقولها للمستخدم في سطر واحد. */
    fun bucketLabel(key: String): String = when (key) {
        "expired" -> "منتهي"
        else -> "فاضل " + key.drop(1) + " يوم"
    }

    // ------------------------------------------------------------------ التاريخ

    /** فرق الأيام بالتقويم (مش بالساعات) — نفس `daysBetween` في البرنامج الحالي. */
    fun daysBetween(from: String, to: String): Int = try {
        ChronoUnit.DAYS.between(LocalDate.parse(from), LocalDate.parse(to)).toInt()
    } catch (e: Throwable) {
        0
    }

    /** كلام الصلاحية زي ما هو في البرنامج الحالي — من مكان واحد. */
    fun label(daysLeft: Int): String = when {
        daysLeft < 0 -> "انتهى من ${-daysLeft} يوم"
        daysLeft == 0 -> "بينتهي النهاردة"
        daysLeft == 1 -> "بينتهي بكرة"
        else -> "فاضل $daysLeft يوم"
    }

    // ------------------------------------------------------------------ القراءة من القاعدة

    /**
     * التشغيلات وبنود البيع من المستندات. القراءة محدودة: التشغيلات = بنود شرا لها تاريخ،
     * وبنود البيع بتتقري **للأصناف اللي لها تشغيلات بس** — فالملفات اللي مفيهاش تواريخ
     * انتهاء بتقرا صفر صفوف ومابتتأثرش.
     */
    fun load(sql: Sql): Ledger {
        val batches = sql.query(
            """SELECT COALESCE(t.id,''), COALESCE(t.invoice_id,''), COALESCE(t.product_id,''),
                      COALESCE(t.product_name,''), t.unit, COALESCE(t.expiry_date,''),
                      COALESCE(t.qty,0) * COALESCE(t.unit_factor,1),
                      COALESCE(i.party_name,''), COALESCE(i.created_at,'')
               FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
               WHERE i.type = 'purchase' AND COALESCE(i.kept,1) = 1
                 AND t.expiry_date IS NOT NULL AND t.expiry_date <> ''""",
            emptyList(),
        ).map {
            val productId = (it[2] as? String)?.ifBlank { null }
            val name = it[3] as? String ?: ""
            Batch(
                lineId = it[0] as String,
                invoiceId = it[1] as String,
                productKey = keyOf(productId, name),
                productId = productId,
                productName = name,
                unit = it[4] as? String,
                expiry = (it[5] as String).trim(),
                qty = (it[6] as? Number)?.toDouble() ?: 0.0,
                supplier = (it[7] as? String)?.ifBlank { null },
                createdAt = it[8] as? String ?: "",
            )
        }
        if (batches.isEmpty()) return Ledger(emptyList(), emptyList(), 0.0)

        val ids = batches.mapNotNull { it.productId }.distinct()
        val names = batches.filter { it.productId == null }.map { it.productName.trim() }.distinct()
        val sales = ArrayList<Sale>()
        for (chunk in ids.chunked(400)) {
            sales += readSales(sql, "t.product_id IN (" + chunk.joinToString(",") { "?" } + ")", chunk)
        }
        for (chunk in names.chunked(400)) {
            sales += readSales(sql, "t.product_id IS NULL AND t.product_name IN (" + chunk.joinToString(",") { "?" } + ")", chunk)
        }
        // **مرتجع الشراء بينقص التشغيلة** (عيب ٣٤ · ob-113): كان بيتقرا كبيع بس، فالبضاعة اللي
        // رجعت للمورد كانت بتفضل محسوبة كأنها في المخزن.
        for (chunk in ids.chunked(400)) {
            sales += readSales(sql, "t.product_id IN (" + chunk.joinToString(",") { "?" } + ")", chunk, types = "'purchase_return'")
        }
        for (chunk in names.chunked(400)) {
            sales += readSales(
                sql,
                "t.product_id IS NULL AND t.product_name IN (" + chunk.joinToString(",") { "?" } + ")",
                chunk,
                types = "'purchase_return'",
            )
        }
        val ledger = allocate(batches, sales)
        // **الجرد**: آخر جرد لكل صنف أساس جديد — والصفوف الناقصة بتتعدّ ما بتتخمّنش.
        val counts = ArrayList<CountBaseline>()
        var missing = 0
        for (chunk in ids.chunked(400)) {
            for (r in sql.query(
                "SELECT product_id, qty, COALESCE(created_at,''), COALESCE(created_ms,0) FROM stock_movements" +
                    " WHERE kind = 'count' AND product_id IN (" + chunk.joinToString(",") { "?" } + ")",
                chunk,
            )) {
                val pid = (r[0] as? String)?.ifBlank { null }
                val qty = r[1] as? Number
                val at = (r[2] as? String) ?: ""
                if (pid == null || qty == null || at.isBlank()) {
                    missing++
                    continue
                }
                // **يوم القاهرة مش أول ١٠ حروف من نص UTC** (عيب ٤١): جرد بين ١٢ و٢ بالليل
                // بتوقيت القاهرة كان بيتحسب على يوم فات.
                val day = CairoTime.logStampOf(at).take(10)
                counts.add(CountBaseline("id:$pid", qty.toDouble(), day, afterNet = afterNetOf(pid, day, sales)))
            }
        }
        return reconcile(ledger, counts, missing)
    }

    /** صافي اللي اتحرك **بعد** يوم الجرد للصنف: بيع ومرتجع شراء بيزيدوا الصرف، مرتجع البيع بيرجّع. */
    private fun afterNetOf(productId: String, countDay: String, sales: List<Sale>): Double {
        val key = "id:$productId"
        var net = 0.0
        for (s in sales) {
            if (s.productKey != key) continue
            if (CairoTime.logStampOf(s.createdAt).take(10) <= countDay) continue
            net += if (s.isReturn) -s.qty else s.qty
        }
        return Money.round2(net)
    }

    private fun readSales(sql: Sql, where: String, args: List<Any?>, types: String = "'cash_sale','credit_sale','sale_return'"): List<Sale> = sql.query(
        """SELECT COALESCE(t.id,''), COALESCE(t.invoice_id,''), COALESCE(t.product_id,''),
                  COALESCE(t.product_name,''), COALESCE(t.qty,0) * COALESCE(t.unit_factor,1),
                  COALESCE(i.type,''), COALESCE(i.ref_invoice_id,''), COALESCE(i.created_at,'')
           FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
           WHERE i.type IN ($types) AND COALESCE(i.kept,1) = 1
             AND $where
           ORDER BY i.created_at, i.id""",
        args,
    ).map {
        val productId = (it[2] as? String)?.ifBlank { null }
        val name = it[3] as? String ?: ""
        val type = it[5] as? String ?: ""
        Sale(
            lineId = it[0] as String,
            invoiceId = it[1] as String,
            productKey = keyOf(productId, name),
            productName = name,
            qty = (it[4] as? Number)?.toDouble() ?: 0.0,
            isReturn = type == "sale_return",
            refInvoiceId = (it[6] as? String)?.ifBlank { null },
            createdAt = it[7] as? String ?: "",
            preferInvoiceId = if (type == "purchase_return") (it[6] as? String)?.ifBlank { null } else null,
        )
    }

    /** التقرير على طول من القاعدة. */
    fun reportFrom(sql: Sql, today: String, days: List<Int> = DEFAULT_BUCKETS): Report =
        report(load(sql), today, days)
}
