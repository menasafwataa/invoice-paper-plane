package com.almandoub.nativeapp

/**
 * **سطر واحد في `activity_log` بعد كل حفظ ناجح** (قرار الوالد، ٢ يناير ٢٠٢٧).
 *
 * الشاشة «سجل النشاط» كانت بتقرا جدول محدش بيكتب فيه غير تعديل طرف والاستيراد — يعني بتوعد
 * بـ«كل اللي اتعمل في البرنامج» وبتعرض حاجة تانية. الدالة دي بتكتب السطر بعد ما الحفظ ينجح
 * وبس: مفيش أي حساب، ومفيش أي كتابة في جدول تاني، ولو الكتابة فشلت بترجع `false` وما بترميش —
 * الحفظ اللي نجح خلاص ما بيتلمسش.
 *
 * الشكل زي صفوف `BackupStore.logAdd`: `action` الفعل بالعربي، `field` اسم المستند،
 * و`new_value` ملخص قصير مقروء (المبلغ والطرف).
 */
object ActivityLogWrite {
    const val DOC_INVOICE = "invoice"
    const val DOC_VOUCHER = "voucher"
    const val DOC_EXPENSE = "expense"
    const val DOC_ITEM = "item"
    const val DOC_PARTY = "party"

    fun record(
        db: BackupStore,
        docId: String?,
        docType: String,
        action: String,
        field: String,
        summary: String,
    ): Boolean = try {
        db.sql.exec(
            "INSERT INTO activity_log(id, doc_id, doc_type, action, field, old_value, new_value, at_iso, at_ms, who) VALUES(?,?,?,?,?,?,?,?,?,?)",
            listOf(
                java.util.UUID.randomUUID().toString(),
                docId.orEmpty(),
                docType,
                action,
                field,
                null,
                summary,
                java.time.Instant.now().toString(),
                System.currentTimeMillis(),
                // **اسم العضو** مش «محلي» (عيب ٢٤) — نفس مصدر `BackupStore.logAdd`.
                db.activityWho(),
            ),
        )
        true
    } catch (e: Throwable) {
        false
    }
}
