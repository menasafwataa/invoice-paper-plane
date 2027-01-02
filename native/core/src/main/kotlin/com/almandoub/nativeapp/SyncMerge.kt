package com.almandoub.nativeapp

import org.json.JSONObject

/**
 * **قواعد دمج المزامنة** (٢ يناير ٢٠٢٧) — الملف المشترك بين جهازين.
 *
 * النقل نفسه (ملف بيتبادل على واتساب/درايف) لسه، لكن **القرار** اللي بيتاخد على كل صف هو ده،
 * ومكتوب هنا لوحده عشان يتختبر من غير شاشة ولا ملف:
 *
 * 1. **الأحدث بيكسب**: الصف اللي ختم تعديله أكبر هو اللي بيتكتب. التعادل ⇒ المحلي بيفضل
 *    (ما بنغيّرش حاجة على شكّ).
 * 2. **مفيش دمج بين شركتين**: صف شركة تانية ما بيتلمسش — `company_id` شرط على كل صف.
 * 3. **الحسابات المشتقة محلية**: `parties.balance` و`products.qty` بيتحسبوا من المستندات
 *    والحركات على الجهاز، مش من الملف. الملف بيجيب **المدخلات** (اسم · تليفون · سعر · تكلفة ·
 *    رصيد افتتاحي)، والقاعدة بتحسب الباقي. من غير القاعدة دي، صف قديم من جهاز تاني بيمسح
 *    أرصدة حقيقية.
 * 4. **الحذف ناعم**: مفيش `DELETE` من الدمج. الصفوف بتتشال بعلامة (`kept` · `stopped_at`) اللي
 *    بتيجي في الصف نفسه، فالحذف بينتشر بدل ما يرجع مع أول مزامنة.
 */
object SyncMerge {

    /**
     * **جداول المزامنة**: اسم الجدول في ملف التصدير ← الجدول المحلي.
     *
     * اللي مش في القايمة ما بيتدمجش: الإعدادات (`settings`) تفضيلات جهاز، و`members`/`roles`/
     * `permissions` ملك صاحب الحساب مش بتيجي من ملف حد تاني.
     */
    fun localTable(exportTable: String): String? = when (exportTable) {
        "customers", "suppliers" -> "parties"
        "products" -> "products"
        else -> null
    }

    /**
     * **ختم الصف**: `updated_ms` لو موجود، وإلا `created_ms` (صف قديم أو جدول لسه بلا ختم تعديل).
     * صف بلا أي ختم = صفر، يعني أقدم من أي حاجة جديدة ⇒ الجديد بيكسبه.
     */
    fun stampOf(row: JSONObject): Long {
        val updated = if (row.has("updated_ms") && !row.isNull("updated_ms")) row.optLong("updated_ms", 0L) else 0L
        if (updated > 0L) return updated
        return if (row.has("created_ms") && !row.isNull("created_ms")) row.optLong("created_ms", 0L) else 0L
    }

    /** ناخد الوارد؟ الأحدث بيكسب، والتعادل بيسيب المحلي زي ما هو. */
    fun take(incoming: Long, local: Long): Boolean = incoming > local
}
