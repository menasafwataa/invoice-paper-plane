package com.almandoub.nativeapp.backup

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * **كلام الشاشة**: الأرقام بتبان بالعربي وبالاسم اللي مينا يعرفه، مش بأسماء الجداول في القاعدة.
 * الشاشة بتعرض نفس السطور دي قبل النسخة وبعدها، فاللي بيشوف «13,110 فاتورة» في الملف بيلاقي
 * نفس الرقم في البرنامج — أو بيلاقي الفرق مكتوب بالاسم.
 */
object BackupReport {

    private val TABLE_LABELS = mapOf(
        "invoices" to "فواتير",
        "invoice_items" to "بنود فواتير",
        "customers" to "عملاء",
        "suppliers" to "موردين",
        "payments" to "سندات",
        "products" to "أصناف",
        "stock_movements" to "حركة مخزون",
        "product_stock" to "أرصدة مخازن",
        "stock_transfers" to "تحويل مخزون",
        "price_lists" to "قوايم أسعار",
        "price_list_prices" to "أسعار القوايم",
        "product_categories" to "أقسام",
        "warehouses" to "مخازن",
        "expenses" to "مصاريف",
        "quotations" to "عروض أسعار",
        "customer_visits" to "زيارات",
        "cheques" to "شيكات",
        "rep_advances" to "عهد مناديب",
        "promotions" to "عروض",
        "orders" to "طلبات",
        "notifications" to "إشعارات",
        "wanted_items" to "قايمة النواقص",
        "member_targets" to "تارجت",
        "activity_log" to "سجل الحركة",
        "doc_photos" to "صور مستندات",
        "activation_requests" to "طلبات تفعيل",
        "branches" to "فروع",
        "company_settings" to "إعدادات الشركة",
        "role_permissions" to "صلاحيات الأدوار",
        "user_permissions" to "صلاحيات المستخدمين",
        "notification_private" to "إشعارات خاصة",
        "supervisor_reps" to "مشرفين ومناديب",
        // **اللي كان بيطلع إنجليزي على شاشة النسخة** (٢ يناير ٢٠٢٧): `roles: 8` و`companies: 1`
        // كانوا بيرجعوا باسم الجدول الخام لأنهم مش في الخريطة. أي جدول بيتعدّ في النسخة لازم
        // يكون هنا — و`BackupReportLabelsTest` بيفشل لو واحد ناقص.
        "companies" to "شركات",
        "roles" to "أدوار",
        "members" to "أعضاء",
        "permissions" to "صلاحيات",
        "scheduled_messages" to "رسائل مجدولة",
        "reps" to "مناديب",
        "parties" to "أطراف",
        "product_qty_offers" to "عروض كميات",
        "product_qty_tiers" to "شرائح كميات",
        "settings" to "إعدادات",
        "item_chunk" to "فهرس الأصناف",
        "chunks" to "تشنكات البيانات",
        "invoice_raw" to "بنود خام",
        "meta" to "بيانات وصفية",
    )

    private val COLUMN_LABELS = mapOf(
        "total" to "الإجمالي",
        "paid_amount" to "المدفوع",
        "subtotal" to "قبل الخصم",
        "discount" to "خصم",
        "extra_total" to "إضافات",
        "refund_cash" to "مرتجع نقدي",
        "amount" to "المبلغ",
        "qty" to "الكمية",
        "delta" to "حركة",
        "price" to "السعر",
        "unit_cost" to "التكلفة",
        "opening_balance" to "رصيد افتتاحي",
        "credit_limit" to "حد ائتمان",
        "cost_price" to "سعر الشراء",
        "sale_price" to "سعر البيع",
    )

    fun tableLabel(table: String): String = TABLE_LABELS[table] ?: table

    fun columnLabel(column: String): String = COLUMN_LABELS[column] ?: column

    /** "13,110" — فاصلة كل تلاتة، زي باقي الشاشات. */
    fun count(n: Int): String = String.format(Locale.US, "%,d", n)

    fun money(v: Double): String = String.format(Locale.US, "%,.2f", v)

    /** "2.4 ثانية" أو "640 مللي" — الرقم اللي مينا بيحاسبه على تليفونه. */
    fun duration(ms: Long): String =
        if (ms < 1000) "$ms مللي" else String.format(Locale.US, "%.1f ثانية", ms / 1000.0)

    /**
     * **تنبيه الصور** (١ يناير ٢٠٢٧): الصور ملفات على الجهاز ومش جوه ملف البيانات، فلازم
     * الشاشة تقولها قبل ما المستخدم يفتكر إنه خد كل حاجة. `null` = مفيش صور، مفيش كلام.
     */
    fun photoNote(n: BackupNumbers.Numbers): String? {
        val count = n.count("doc_photos")
        if (count <= 0) return null
        return "$count صورة مستندات على الجهاز — مش جوه ملف البيانات. خد «نسخة الصور» كمان."
    }

    /** سطر واحد بيوصف الملف: أهم الأعداد في سطر. */
    fun summary(n: BackupNumbers.Numbers): String {
        val parts = ArrayList<String>()
        for (t in listOf("invoices", "invoice_items", "customers", "suppliers", "payments", "products", "stock_movements")) {
            val c = n.count(t)
            if (c > 0) parts.add(count(c) + " " + tableLabel(t))
        }
        if (parts.isEmpty()) return "الملف فاضي — مفيش صف واحد"
        return parts.joinToString(" · ")
    }

    /**
     * سطر لكل جدول: العدد ومجموع كل عمود فلوس. الجداول اللي فيها صفوف بس، الأكبر الأول.
     */
    fun tableLines(n: BackupNumbers.Numbers, max: Int = 60): List<String> {
        val out = ArrayList<String>()
        val tables = n.tables().filter { n.count(it) > 0 }
            .sortedWith(compareByDescending<String> { n.count(it) }.thenBy { it })
        for (t in tables.take(max)) {
            val sums = n.columnsOf(t).filter { it.second != 0.0 || n.money.containsKey("$t.${it.first}") }
                .joinToString(" · ") { "${columnLabel(it.first)} ${money(it.second)}" }
            out.add(tableLabel(t) + ": " + count(n.count(t)) + (if (sums.isEmpty()) "" else " · $sums"))
        }
        if (tables.size > max) out.add("و" + count(tables.size - max) + " جدول تاني")
        return out
    }

    /** سطور المقارنة: «اسم الجدول: في الملف ← على الجهاز». */
    fun diffLines(diff: List<String>): List<String> = diff.map { "⚠ $it" }

    fun whenLabel(iso: String): String = try {
        val at = Instant.parse(iso).atZone(ZoneId.of("Africa/Cairo"))
        DateTimeFormatter.ofPattern("d MMM yyyy · h:mm a", Locale.forLanguageTag("ar-EG")).format(at)
    } catch (e: Throwable) {
        iso
    }

    /** حكم أخير في سطر: مطابق ولا فيه فرق. */
    fun verdict(ok: Boolean, problems: List<String>): String =
        if (ok) "✓ النسخة مطابقة للأرقام — كل صف وكل قرش في مكانه"
        else "⚠ فيه فرق: " + problems.joinToString(" · ")
}
