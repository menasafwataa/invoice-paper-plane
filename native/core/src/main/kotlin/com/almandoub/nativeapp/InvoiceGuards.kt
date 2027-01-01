package com.almandoub.nativeapp

/**
 * **تحذيرات الفاتورة قبل الحفظ** — بيع بأقل من التكلفة، وكمية أكبر من المتاح.
 *
 * القاعدة من البرنامج الحالي (`src/routes/_authenticated/new-invoice.tsx:6057` للتحذير الأول
 * و`:3552` للتحذير التاني): **تحذير مش منع** — الشاشة بتقول للمستخدم قبل ما يحفظ، وهو بيقرر.
 * المنع الحقيقي في القديم كان لحد الائتمان بس.
 *
 * الحساب هنا نقي (مدخلات داخلة، نص خارج) عشان يتست من غير شاشة، والشاشة بتنادي عليه في كل
 * تعديل — فالتحذير بيبان **وانت لسه بتكتب**، مش بعد الحفظ.
 */
object InvoiceGuards {

    /** سطر واحد من الفاتورة زي ما الشاشة شايفاه. */
    data class Line(
        val name: String,
        val productId: String?,
        /** الكمية بالوحدة المختارة على السطر. */
        val qty: Double,
        /** معامل الوحدة المختارة (كرتونة = ١٢ حبة يبقى ١٢). */
        val factor: Double,
        /** سعر الوحدة المختارة. */
        val price: Double,
        /** تكلفة الوحدة المختارة (نفس وحدة السعر). صفر/فاضي = التكلفة مش معروفة. */
        val unitCost: Double?,
        /** الوحدة الصغرى لعرض المتاح. */
        val unit: String?,
        /** سطر هدية من عرض — سعره صفر عن قصد، مش خسارة. */
        val isGift: Boolean,
    )

    data class BelowCost(val name: String, val price: Double, val cost: Double)
    data class OverAvailable(val name: String, val wanted: Double, val available: Double, val unit: String)

    private fun r2(v: Double): Double = Money.round2(v)

    /**
     * **خصم أكبر من إجمالي الفاتورة** — ده اللي خلّى فاتورة شراء عند مينا (ق-07674) تطلع
     * بإجمالي سالب: خصم ٦,٩٩٤٫٥٠ على إجمالي ٢,٦٤٢٫٥٠. القديم قبله وحفظه؛ إحنا بنمنعه.
     */
    fun discountOverSubtotal(subtotal: Double, discount: Double): Boolean =
        r2(discount) > r2(subtotal) + 0.004

    /** أنواع البيع اللي التحذيرات بتخصّها (الشراء والمرتجعات لأ). */
    fun isSale(type: String): Boolean = type == "sale" || type == "credit_sale" || type == "cash_sale"

    /**
     * **بيع بأقل من التكلفة**: سعر الوحدة أقل من تكلفتها. الهدايا مستثناة (سعرها صفر عن قصد)،
     * والسطر اللي تكلفته مش معروفة ما بيتحذّرش عليه — مفيش رقم نقارن بيه، وما بنخترعش واحد.
     */
    fun belowCost(lines: List<Line>, type: String): List<BelowCost> {
        if (!isSale(type)) return emptyList()
        val out = ArrayList<BelowCost>()
        for (l in lines) {
            if (l.isGift) continue
            val cost = l.unitCost ?: continue
            if (cost <= 0.0) continue
            if (l.qty <= 0.0) continue
            if (r2(l.price) < r2(cost) - 0.004) out.add(BelowCost(l.name, r2(l.price), r2(cost)))
        }
        return out
    }

    /**
     * **كمية أكبر من المتاح**: مجموع الكمية بالوحدة الصغرى أكبر من الرصيد المعروض.
     * الأصناف اللي مش في الخريطة (ما اتحمّلتش) ما بتتحذّرش — «مش معروف» ≠ «صفر».
     */
    fun overAvailable(lines: List<Line>, available: Map<String, Double>): List<OverAvailable> {
        val wanted = LinkedHashMap<String, MutableList<Line>>()
        for (l in lines) {
            val pid = l.productId ?: continue
            if (l.qty <= 0.0) continue
            wanted.getOrPut(pid) { ArrayList() }.add(l)
        }
        val out = ArrayList<OverAvailable>()
        for ((pid, group) in wanted) {
            val have = available[pid] ?: continue
            val need = r2(group.sumOf { r2(it.qty * (if (it.factor > 0.0) it.factor else 1.0)) })
            if (need > r2(have) + 0.004) {
                val first = group.first()
                out.add(OverAvailable(first.name, need, r2(have), first.unit ?: "قطعة"))
            }
        }
        return out
    }

    /** نتيجة فحص حد الائتمان. */
    data class Credit(
        /** الحد نفسه، أو `null` = مفيش حد (مش «حد صفر»). */
        val limit: Double?,
        /** رصيد الطرف بعد الفاتورة دي. */
        val after: Double,
        /** قد إيه عدّى الحد (صفر لو مش متجاوز). */
        val over: Double,
        val warn: Boolean,
        /** المنع للمندوب بس — المالك والمدير بيكمّلوا بعد تأكيد. */
        val block: Boolean,
    )

    /**
     * **حد الائتمان**: الرصيد بعد الفاتورة مقابل حد الطرف.
     *
     * - **مفيش حد** (`null` أو صفر) يبقى مفيش تحذير خالص — «مفيش حد» ≠ «حد صفر».
     * - **المندوب بيتوقف** عند التجاوز، والمالك/المدير بيكمّلوا بعد تأكيد (قرار مينا ١ يناير ٢٠٢٧).
     * - المبلغ = اللي هيتضاف على دين الطرف (إجمالي الفاتورة - المدفوع).
     */
    fun creditCheck(currentBalance: Double, limit: Double?, amount: Double, isRep: Boolean): Credit {
        val after = r2(currentBalance + Math.max(amount, 0.0))
        if (limit == null || limit <= 0.0) return Credit(null, after, 0.0, false, false)
        if (amount <= 0.0) return Credit(r2(limit), after, 0.0, false, false)
        val over = r2(after - limit)
        val warn = over > 0.004
        return Credit(r2(limit), after, if (warn) over else 0.0, warn, warn && isRep)
    }

    /**
     * **مرتجع بدون الفاتورة الأصلية**: المالك أو المدير بس (قاعدة الويب `new-invoice.tsx:3566`).
     * المنع هنا مش تحذير: مرتجع بلا أصل مش بيتحقق من كمية مباعة، فبيفتح باب إرجاع بضاعة ما اتباعتش.
     *
     * بيرجّع رسالة الرفض بالعربي، أو `null` لو مسموح.
     */
    fun returnNeedsOriginal(type: String, hasOriginal: Boolean, role: Role?): String? {
        val isReturn = type == "sale_return" || type == "purchase_return"
        if (!isReturn || hasOriginal) return null
        return if (role == Role.OWNER || role == Role.MANAGER) null
        else "مرتجع بدون الفاتورة الأصلية يحتاج المالك أو المدير — ابدأ المرتجع من شاشة الفاتورة الأصلية."
    }

    /** جملة تحذير حد الائتمان، أو فاضية لو مفيش تجاوز. */
    fun creditText(name: String, c: Credit): String {
        if (!c.warn) return ""
        val head = "حد الائتمان لـ$name ${Paper.money(c.limit ?: 0.0)} — الرصيد بعد الفاتورة ${Paper.money(c.after)}"
        return if (c.block) "$head (عدّى الحد — الحفظ مقفول لدور المندوب)"
        else "$head (عدّى الحد بـ${Paper.money(c.over)})"
    }

    /**
     * **جملة الشاشة**: واحدة، واضحة، وبتحكي اللي هيحصل. فاضية لو مفيش تحذير.
     * (نفس أسلوب القديم: بيقول الأسماء والأرقام، مش «فيه مشكلة».)
     */
    fun text(below: List<BelowCost>, over: List<OverAvailable>): String {
        val parts = ArrayList<String>()
        if (below.isNotEmpty()) {
            val names = below.take(3).joinToString("، ") { "${it.name} (${Paper.money(it.price)} < ${Paper.money(it.cost)})" }
            parts.add(
                if (below.size == 1) "بتبيع بأقل من التكلفة: $names"
                else "بتبيع ${below.size} أصناف بأقل من التكلفة: $names" + (if (below.size > 3) "…" else "")
            )
        }
        if (over.isNotEmpty()) {
            val names = over.take(3).joinToString("، ") {
                "${it.name} — عايز ${Paper.qtyText(it.wanted)} والمتاح ${Paper.qtyText(it.available)} ${it.unit}"
            }
            parts.add(
                if (over.size == 1) "الكمية أكبر من المتاح: $names"
                else "${over.size} أصناف كميتها أكبر من المتاح: $names" + (if (over.size > 3) "…" else "")
            )
        }
        return parts.joinToString(" · ")
    }
}
