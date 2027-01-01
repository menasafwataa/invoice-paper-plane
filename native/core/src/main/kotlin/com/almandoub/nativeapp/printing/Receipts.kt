package com.almandoub.nativeapp.printing

import com.almandoub.nativeapp.BackupStore
import com.almandoub.nativeapp.Paper
import com.almandoub.nativeapp.Reports
import com.almandoub.nativeapp.dateText

/**
 * **بناء ورق الإيصالات**: فاتورة · سند · كشف حساب · طباعة تجريبية.
 *
 * كل رقم هنا جاي من طبقة الرقم الواحد (`Paper.accountLines` · `Paper.money`) — مفيش رقم بيتحسب
 * في الطباعة. الخمسة سطور بتتكتب بنفس أسمائها وترتيبها اللي على الشاشة والورق.
 */
object Receipts {

    private fun header(storeName: String, storePhone: String, logo: Boolean): MutableList<ReceiptDoc.Block> {
        val blocks = ArrayList<ReceiptDoc.Block>()
        if (logo) blocks.add(ReceiptDoc.Block.Logo())
        blocks.add(ReceiptDoc.Block.Title(storeName.ifBlank { "فاتورة" }))
        if (storePhone.isNotBlank()) blocks.add(ReceiptDoc.Block.Meta("ت: " + storePhone))
        return blocks
    }

    fun invoice(
        d: BackupStore.InvoiceDetail,
        storeName: String,
        storePhone: String = "",
        logo: Boolean = true,
    ): ReceiptDoc {
        val blocks = header(storeName, storePhone, logo)
        val number = if (d.number.isBlank()) "بدون رقم · " + d.id.take(8) else d.number
        blocks.add(ReceiptDoc.Block.Meta("فاتورة $number — " + Paper.typeLabel(d.type)))
        // **إجمالي الكمية تحت رقم الفاتورة على طول** (قرار مينا ٢٥ ديسمبر) — مش بعد جدول البنود.
        val tq = Paper.totalQty(d)
        if (tq > 0) blocks.add(ReceiptDoc.Block.Line("إجمالي الكمية: " + Paper.qtyText(tq)))
        blocks.add(ReceiptDoc.Block.Meta(d.partyName + " · " + dateText(d.createdAt)))
        blocks.add(ReceiptDoc.Block.Rule())
        for (l in d.lines) {
            blocks.add(
                ReceiptDoc.Block.Item(
                    name = l.productName,
                    qty = Paper.qtyText(l.qty),
                    price = Paper.money(l.price),
                    total = Paper.money(l.total),
                )
            )
        }
        blocks.add(ReceiptDoc.Block.Rule())
        for (line in Paper.accountLines(d)) {
            blocks.add(ReceiptDoc.Block.Kv(line.label, line.value))
        }
        if (d.overpaid > 0.005) {
            blocks.add(ReceiptDoc.Block.Line("زيادة مدفوعة: " + Paper.money(d.overpaid) + Paper.overpaidNote(d)))
        }
        d.footerNote?.takeIf { it.isNotBlank() }?.let {
            blocks.add(ReceiptDoc.Block.Rule())
            it.split("\n").forEach { line -> blocks.add(ReceiptDoc.Block.Line(line)) }
        }
        blocks.add(ReceiptDoc.Block.Rule())
        blocks.add(ReceiptDoc.Block.Meta("شكرًا لتعاملكم معنا"))
        blocks.add(ReceiptDoc.Block.Space(3))
        blocks.add(ReceiptDoc.Block.Cut)
        return ReceiptDoc(blocks)
    }

    fun voucher(
        v: BackupStore.Voucher,
        storeName: String,
        storePhone: String = "",
        invoiceNumber: String? = null,
        logo: Boolean = true,
    ): ReceiptDoc {
        val blocks = header(storeName, storePhone, logo)
        val kind = if (v.direction == "out") "سند صرف" else "سند قبض"
        val number = if (v.number.isBlank()) "بدون رقم" else v.number
        blocks.add(ReceiptDoc.Block.Meta("$kind $number"))
        blocks.add(ReceiptDoc.Block.Meta(dateText(v.createdAt)))
        blocks.add(ReceiptDoc.Block.Rule())
        blocks.add(ReceiptDoc.Block.Kv("الطرف", v.partyName))
        blocks.add(ReceiptDoc.Block.Kv("المبلغ", Paper.money(v.amount), bold = true))
        blocks.add(ReceiptDoc.Block.Kv("الطريقة", v.method ?: "نقدي"))
        if (!invoiceNumber.isNullOrBlank()) blocks.add(ReceiptDoc.Block.Kv("مربوط بفاتورة", invoiceNumber))
        blocks.add(ReceiptDoc.Block.Rule())
        blocks.add(ReceiptDoc.Block.Meta("شكرًا لتعاملكم معنا"))
        blocks.add(ReceiptDoc.Block.Space(3))
        blocks.add(ReceiptDoc.Block.Cut)
        return ReceiptDoc(blocks)
    }

    fun statement(
        st: BackupStore.Statement,
        storeName: String,
        storePhone: String = "",
        from: String? = null,
        to: String? = null,
        logo: Boolean = true,
    ): ReceiptDoc {
        val blocks = header(storeName, storePhone, logo)
        blocks.add(ReceiptDoc.Block.Meta("كشف حساب: " + st.name + " — " + if (st.kind == "supplier") "مورد" else "عميل"))
        blocks.add(ReceiptDoc.Block.Meta("تاريخ الطباعة: " + dateText(java.time.Instant.now().toString())))
        if (!from.isNullOrBlank() && !to.isNullOrBlank()) {
            blocks.add(ReceiptDoc.Block.Meta("الفترة: " + dateText(from) + " — " + dateText(to)))
        }
        blocks.add(ReceiptDoc.Block.Rule())
        blocks.add(ReceiptDoc.Block.Kv("الرصيد الافتتاحي", Paper.money(st.opening)))
        blocks.add(ReceiptDoc.Block.Rule())
        for (r in st.rows) {
            blocks.add(
                ReceiptDoc.Block.Movement(
                    date = r.date,
                    label = if (r.isVoucher) "سند" else r.label,
                    number = r.number,
                    amount = Paper.money(r.effect),
                    balance = Paper.money(r.running),
                )
            )
        }
        blocks.add(ReceiptDoc.Block.Rule())
        // **سطور الفترة**: نفس سطور كشف A4 **بنفس الكلمات بالحرف** — مستند واحد لازم يتقرا
        // بنفس الصياغة على أي ورق. كان الكشف الحراري بيطبع الافتتاحي والحركات والرصيد الحالي بس،
        // فالورقة كانت بأرقام أقل من A4. الضريبة بتظهر بس لما يكون فيه ضريبة (زي A4 بالحرف).
        if (st.taxTotal != 0.0) blocks.add(ReceiptDoc.Block.Kv("ضريبة القيمة المضافة", Paper.money(st.taxTotal)))
        blocks.add(ReceiptDoc.Block.Kv("إجمالي مدين (الفترة)", Paper.money(st.debit)))
        blocks.add(ReceiptDoc.Block.Kv("إجمالي دائن (الفترة)", Paper.money(st.credit)))
        blocks.add(ReceiptDoc.Block.Kv("الصافي (الفترة)", Paper.money(st.net)))
        blocks.add(ReceiptDoc.Block.Kv("الرصيد الحالي", Paper.money(st.closing), bold = true))
        blocks.add(ReceiptDoc.Block.Space(3))
        blocks.add(ReceiptDoc.Block.Cut)
        return ReceiptDoc(blocks)
    }

    /**
     * **تقرير على الإيصال الحراري ٨٠ مم** — نفس اللي `Reports.html` بيرسمه: العنوان والمحل
     * والفترة وتاريخ الطباعة والملخص، وبعدين كل جدول بعنوانه وصفوفه وملاحظته.
     *
     * الأرقام والسطور جاية من `Reports.Sheet` نفسه، فالشاشة والورق A4 والحراري مستحيل يختلفوا.
     */
    fun report(
        sheet: Reports.Sheet,
        storeName: String,
        storePhone: String = "",
        logo: Boolean = true,
    ): ReceiptDoc {
        val blocks = header(storeName, storePhone, logo)
        blocks.add(ReceiptDoc.Block.Meta(sheet.title))
        blocks.add(ReceiptDoc.Block.Meta(sheet.period))
        blocks.add(ReceiptDoc.Block.Meta("تاريخ الطباعة: " + sheet.printedAt))
        if (sheet.summary.isNotEmpty()) {
            blocks.add(ReceiptDoc.Block.Rule())
            for (l in sheet.summary) blocks.add(ReceiptDoc.Block.Kv(l.label, l.value, bold = l.strong))
        }
        for (b in sheet.blocks) {
            if (b.rows.isEmpty()) continue
            blocks.add(ReceiptDoc.Block.Rule())
            blocks.add(ReceiptDoc.Block.Line(b.title, bold = true))
            if (b.headers.isNotEmpty()) blocks.add(ReceiptDoc.Block.Meta(b.headers.joinToString(" · ")))
            for (r in b.rows) blocks.add(ReceiptDoc.Block.Line(r.joinToString(" · ")))
            val note = b.note
            if (!note.isNullOrBlank()) blocks.add(ReceiptDoc.Block.Meta(note))
        }
        if (sheet.note.isNotBlank()) {
            blocks.add(ReceiptDoc.Block.Rule())
            blocks.add(ReceiptDoc.Block.Meta(sheet.note))
        }
        blocks.add(ReceiptDoc.Block.Space(3))
        blocks.add(ReceiptDoc.Block.Cut)
        return ReceiptDoc(blocks)
    }

    /**
     * **طباعة تجريبية (تشخيص)**: عربي وإنجليزي وأرقام ومربع — تعرف منها إن الطابعة بتطلع الورقة صح.
     *
     * المربع هو مقياس العرض والاتجاه: لو طلع مقطوع يبقى عرض الورق غلط، ولو طلع مقلوب يبقى محتاج
     * «اقلب الصورة ١٨٠°» في بروفايل الطابعة.
     */
    fun test(storeName: String, storePhone: String = "", logo: Boolean = true): ReceiptDoc {
        val blocks = header(storeName.ifBlank { "اختبار الطباعة" }, storePhone, logo)
        blocks.add(ReceiptDoc.Block.Meta("طباعة تجريبية"))
        blocks.add(ReceiptDoc.Block.Rule())
        blocks.add(ReceiptDoc.Block.Line("العربية: فاتورة تجريبية — الحساب السابق والمدفوع والباقي"))
        blocks.add(ReceiptDoc.Block.Line("English: Total 1,250.00 — printer test"))
        blocks.add(ReceiptDoc.Block.Line("أرقام: ١٢٣٤٥٦٧٨٩٠ · 1234567890"))
        blocks.add(ReceiptDoc.Block.Line("رموز: % / \\ ( ) [ ] - _ : ."))
        blocks.add(ReceiptDoc.Block.Rule())
        blocks.add(ReceiptDoc.Block.Frame())
        blocks.add(ReceiptDoc.Block.Rule())
        blocks.add(ReceiptDoc.Block.Kv("الحساب السابق", "1,000.00"))
        blocks.add(ReceiptDoc.Block.Kv("اجمالي الفاتورة", "250.00"))
        blocks.add(ReceiptDoc.Block.Kv("الاجمالي", "1,250.00"))
        blocks.add(ReceiptDoc.Block.Kv("المدفوع", "250.00"))
        blocks.add(ReceiptDoc.Block.Kv("الحساب الحالي", "1,000.00"))
        blocks.add(ReceiptDoc.Block.Rule())
        blocks.add(ReceiptDoc.Block.Meta("لو الورقة فاضية: جرّب «أغمق» أو غيّر لغة الطابعة من البروفايل"))
        blocks.add(ReceiptDoc.Block.Meta("لو المربع مقلوب: فعّل «اقلب الصورة ١٨٠°»"))
        blocks.add(ReceiptDoc.Block.Space(3))
        blocks.add(ReceiptDoc.Block.Cut)
        return ReceiptDoc(blocks)
    }
}
