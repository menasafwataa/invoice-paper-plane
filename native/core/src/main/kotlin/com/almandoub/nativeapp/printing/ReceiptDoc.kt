package com.almandoub.nativeapp.printing

/**
 * **ورقة الإيصال كسطور** — نفس الورقة بتترسم بطريقتين: صورة (افتراضي) أو نص على صفحة الحروف.
 * الاتنين بيقروا من نفس الـ[ReceiptDoc]، فمستحيل يطلعوا أرقام أو سطور مختلفة.
 *
 * الأرقام نفسها مش بتتحسب هنا: بتيجي جاهزة من `Paper.accountLines` و`InvoiceDetail` و`Statement`.
 */
data class ReceiptDoc(val blocks: List<Block>) {

    fun hasArabic(): Boolean = blocks.any { b ->
        when (b) {
            is Block.Title -> Cp864.needsJoining(b.text)
            is Block.Meta -> Cp864.needsJoining(b.text)
            is Block.Line -> Cp864.needsJoining(b.text)
            is Block.Kv -> Cp864.needsJoining(b.label) || Cp864.needsJoining(b.value)
            is Block.Item -> Cp864.needsJoining(b.name)
            is Block.Movement -> Cp864.needsJoining(b.label)
            else -> false
        }
    }

    sealed class Block {
        /** اسم المحل — أعرض سطر في الورقة. */
        data class Title(val text: String) : Block()

        /** سطر تحت الاسم: التليفون، التاريخ… */
        data class Meta(val text: String) : Block()

        data class Line(val text: String, val bold: Boolean = false) : Block()

        /** سطر حساب: الاسم على اليمين والرقم على الشمال (الخمسة سطور). */
        data class Kv(val label: String, val value: String, val bold: Boolean = false) : Block()

        /** بند فاتورة: اسم الصنف، والكمية × السعر، والإجمالي. */
        data class Item(val name: String, val qty: String, val price: String, val total: String) : Block()

        /** حركة في كشف الحساب: التاريخ والحركة والمبلغ والرصيد بعدها. */
        data class Movement(
            val date: String,
            val label: String,
            val number: String,
            val amount: String,
            val balance: String,
        ) : Block()

        data class Rule(val dashed: Boolean = true) : Block()

        data class Space(val lines: Int = 1) : Block()

        /** مكان اللوجو — الصورة نفسها بتيجي من الشاشة (ملف اللوجو المحفوظ على التليفون). */
        data class Logo(val heightDots: Int = 0) : Block()

        /**
         * **مربع تشخيص**: إطار بعرض الورقة وارتفاع [heightDots].
         *
         * بيستخدم في «طباعة تجريبية» بس: لو المربع طلع مقطوع يبقى عرض الورق غلط، ولو طلع مقلوب
         * يبقى محتاج «اقلب الصورة» في البروفايل.
         */
        data class Frame(val heightDots: Int = 120) : Block()

        object Cut : Block()
    }
}
