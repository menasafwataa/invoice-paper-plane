package com.almandoub.nativeapp

/**
 * **عروض الكميات (شرايح سعرية)**: كل صنف له شرائح، كل شريحة «من كمية» + «السعر».
 * الشرائح **بالوحدة الصغرى** (حبة/قطعة)، والسعر اللي بيتطبق = أعلى شريحة حدها الأدنى ≤ الكمية.
 *
 * مثال: ١ إلى ١٠، ١٠ إلى ٩، ٥٠ إلى ٨. كمية ٥ يبقى ١٠، كمية ١٢ يبقى ٩، كمية ٦٠ يبقى ٨، كمية ٩ يبقى ١٠،
 * وكمية ١٠ بالظبط يبقى ٩ (الحد داخل).
 *
 * كل ده حساب خالص على الشرائح — مفيش قاعدة بيانات ولا أندرويد، عشان يتختبر لوحده.
 */
object QtyTiers {

    data class Tier(val minQty: Double, val price: Double)

    /**
     * الشرائح زي ما هي هتتخزن: مرتبة بالكمية، وشريحة واحدة لكل «من كمية» (الأخيرة تكسب)،
     * والكمية لازم تكون أكبر من صفر. السعر صفر مسموح (ببلاش مش خطأ في البيانات).
     */
    fun normalize(tiers: List<Tier>): List<Tier> {
        val byMin = LinkedHashMap<Double, Tier>()
        for (t in tiers) {
            val min = Money.round2(t.minQty)
            if (min <= 0.0) continue
            byMin[min] = Tier(min, Money.round2(t.price))
        }
        return byMin.values.sortedBy { it.minQty }
    }

    /** أعلى شريحة حدها الأدنى ≤ الكمية. مفيش شريحة مطبقة يبقى `null` (السعر العادي). */
    fun priceFor(tiers: List<Tier>, baseQty: Double): Double? {
        var best: Tier? = null
        for (t in tiers) {
            if (baseQty + 0.000001 < t.minQty) continue
            if (best == null || t.minQty > best.minQty) best = t
        }
        return best?.price
    }

    /**
     * **سعر سطر الفاتورة من الشرائح**: شريحة الوحدة الصغرى × معامل الوحدة المختارة على السطر.
     * السطر المالي في الـcore = `qty × price` من غير معامل، فالمعامل لازم يكون جوّه السعر
     * (نفس قاعدة `lineStartPrice`).
     */
    fun linePrice(tiers: List<Tier>, baseQty: Double, factor: Double): Double? {
        val price = priceFor(tiers, baseQty) ?: return null
        val f = if (factor > 1.0) factor else 1.0
        return Money.round2(price * f)
    }
}
