package com.almandoub.nativeapp

/**
 * **عروض الكميات** — نفس عروض البرنامج القديم (`promotions`): حد كمية + واحد من تلاتة:
 * - `percent`: نسبة خصم من السطر
 * - `amount`: مبلغ خصم من السطر
 * - `bonus`: وحدات هدية مجانية (سطر بسعر صفر)
 *
 * القواعد (قرار مينا ١ يناير ٢٠٢٧):
 * - **شريحة السعر الأول** بتحدد السعر، وبعدها العرض بيتطبق (خصم أو هدية).
 * - لو أكتر من عرض طابق، **الأقوى للمستخدم (أكبر خصم) بيتطبق، واحد بس**.
 * - الهدية بتتضاف كسطر بسعر صفر بنفس الصنف، وبتتحسب في المخزون زي أي بيع، ومش بتدخل في الإجمالي.
 *
 * حساب خالص على العروض — من غير قاعدة بيانات ولا أندرويد، عشان يتختبر لوحده.
 */
object QtyOffers {

    data class Offer(val minQty: Double, val kind: String, val value: Double)

    /** الناتج اللي السطر بياخده من العرض: خصم نسبة/مبلغ، أو عدد وحدات هدية. */
    data class Applied(val offer: Offer, val discountKind: String?, val discountValue: Double, val bonusUnits: Double, val label: String)

    /** العروض زي ما هتتخزن: مرتبة، كمية > صفر، قيمة ≥ صفر، ونوع معروف بس. */
    fun normalize(offers: List<Offer>): List<Offer> {
        val byKey = LinkedHashMap<String, Offer>()
        for (o in offers) {
            val min = Money.round2(o.minQty)
            if (min <= 0.0 || o.value < 0.0) continue
            if (o.kind != "percent" && o.kind != "amount" && o.kind != "bonus") continue
            byKey["$min/${o.kind}"] = Offer(min, o.kind, Money.round2(o.value))
        }
        return byKey.values.sortedWith(compareBy({ it.minQty }, { it.kind }))
    }

    /** **قيمة العرض بالفلوس** للسطر: نسبة أو مبلغ على السطر، والهدية بتمن الوحدة × عدد الوحدات. */
    fun benefit(o: Offer, base: Double, gross: Double, unitPrice: Double): Double {
        if (base + 0.000001 < o.minQty || gross <= 0.0) return 0.0
        return when (o.kind) {
            "percent" -> Money.round2(gross * (if (o.value > 100.0) 100.0 else o.value) / 100.0)
            "amount" -> Money.round2(if (o.value > gross) gross else o.value)
            else -> Money.round2(bonusUnits(o, base) * unitPrice)
        }
    }

    /** عدد وحدات الهدية: كل بلوك كامل من «من كمية» بيدّي `value` وحدات. */
    fun bonusUnits(o: Offer, base: Double): Double {
        if (o.minQty <= 0.0 || base + 0.000001 < o.minQty) return 0.0
        return Math.floor(base / o.minQty + 0.000001) * o.value
    }

    /**
     * **العرض اللي بيتطبق**: أكبر قيمة، ولو اتساووا الأقرب للكمية اللي وصله العميل (حد أدنى أعلى).
     * مفيش عرض مطابق أو قيمته صفر يبقى `null` (السطر زي ما هو).
     */
    fun best(offers: List<Offer>, base: Double, gross: Double, unitPrice: Double): Offer? {
        var best: Offer? = null
        var bestValue = 0.0
        for (o in offers) {
            val v = benefit(o, base, gross, unitPrice)
            if (v <= 0.004) continue
            if (v > bestValue + 0.004 || (Math.abs(v - bestValue) <= 0.004 && best != null && o.minQty > best.minQty)) {
                best = o
                bestValue = v
            }
        }
        return best
    }

    /** اللي السطر بياخده فعلًا من العرض: نوع الخصم وقيمته، أو وحدات الهدية. */
    fun applied(o: Offer, base: Double, gross: Double, unitPrice: Double): Applied = when (o.kind) {
        "percent" -> Applied(o, "percent", if (o.value > 100.0) 100.0 else o.value, 0.0, label(o))
        "amount" -> Applied(o, "amount", benefit(o, base, gross, unitPrice), 0.0, label(o))
        else -> Applied(o, null, 0.0, bonusUnits(o, base), label(o))
    }

    /** نص العرض اللي بيتكتب على السطر: «١٠+ يبقى ٥٪» أو «١٠+ يبقى -٥٠» أو «١٠ + ٢ هدية». */
    fun label(o: Offer): String {
        val q = if (o.minQty == Math.floor(o.minQty)) o.minQty.toLong().toString() else o.minQty.toString()
        val v = if (o.value == Math.floor(o.value)) o.value.toLong().toString() else o.value.toString()
        return when (o.kind) {
            "percent" -> "$q+ يبقى $v٪"
            "amount" -> "$q+ يبقى -$v"
            else -> "$q + $v هدية"
        }
    }
}
