package com.almandoub.nativeapp

import kotlin.math.max
import kotlin.math.round

/**
 * **طبقة الرقم الواحد** — منقولة بالحرف من `src/lib/accounting.ts` في البرنامج الحالي.
 *
 * كل رقم على شاشة الفاتورة (المدفوع · الباقي · أثر الفاتورة على الحساب · رصيد الحساب) بيتحسب هنا
 * مرة واحدة، ومفيش أي مكان تاني بيحسبه. القواعد دي هي قواعد مينا اللي في الكود القديم:
 * - «المدفوع»: `payment_recorded = true` يعني `paid_amount` بالحرف حتى لو صفر؛ البيع النقدي القديم
 *   اللي مكتوب فيه صفر يُعتبر مدفوع بالكامل (بيانات قديمة مش بتتغيّر).
 * - المرتجع: أثره = −الإجمالي + الكاش اللي رجع (`refund_cash`)، مش −الإجمالي.
 * - السند: سالب في اتجاه الطرف الطبيعي، موجب في العكسي.
 */
object Money {
    fun round2(v: Double): Double = round(v * 100.0) / 100.0
}

/** نفس `paidOnInvoice`. */
fun paidOnInvoice(type: String?, total: Double, paidAmount: Double, paymentRecorded: Boolean?): Double {
    if (paymentRecorded == true) return paidAmount
    if (type != "cash_sale") return paidAmount
    return if (paidAmount != 0.0) paidAmount else total
}

/** نفس `returnAccountEffect`: −الإجمالي + الكاش اللي رجع. */
fun returnAccountEffect(total: Double, refundCash: Double): Double =
    Money.round2(-total + max(refundCash, 0.0))

/** نفس `salesEffect`. */
fun salesEffect(type: String?, total: Double): Double = when (type) {
    "cash_sale", "credit_sale" -> total
    "sale_return" -> -total
    else -> 0.0
}

data class Effect(val side: String, val amount: Double)

/** نفس `invoiceEffect`: الجهة والمقدار اللي المستند بيحرّكهم على حساب الطرف. */
fun invoiceEffect(
    type: String?,
    total: Double,
    paidAmount: Double,
    paymentRecorded: Boolean?,
    refundCash: Double,
): Effect? {
    val paidNow = paidOnInvoice(type, total, paidAmount, paymentRecorded)
    return when (type) {
        "credit_sale", "cash_sale" -> Effect("customer", Money.round2(total - paidNow))
        "purchase" -> Effect("supplier", Money.round2(total - paidNow))
        "sale_return" -> Effect("customer", returnAccountEffect(total, refundCash))
        "purchase_return" -> Effect("supplier", returnAccountEffect(total, refundCash))
        else -> null
    }
}

/** نفس `voucherEffect`: سالب في اتجاه الطرف الطبيعي (عميل: داخل)، موجب في العكسي. */
fun voucherEffect(partyType: String?, direction: String?, amount: Double): Double {
    val normal = if (partyType == "supplier") "out" else "in"
    val dir = direction ?: normal
    return if (dir == normal) -amount else amount
}

/** نفس `identityKeyOf`: رقم المستند لو موجود، وإلا المعرّف. */
fun invoiceIdentityKey(type: String?, number: String?, id: String?): String? {
    val n = number?.trim().orEmpty()
    if (n.isNotEmpty()) return "$type:$n"
    return if (!id.isNullOrEmpty()) "id:$id" else null
}
