package com.almandoub.nativeapp

/**
 * **تصدير Excel**: ملف xlsx حقيقي، ورقة لكل حاجة، والأرقام أرقام.
 *
 * ده **ميزة مدفوعة** (زي القديم: Excel مدفوع، والطباعة وPDF مجانية). البوابة في الشاشة
 * (`StoreInfo.isPaid`)، والقرار هنا مش في ملف الكتابة.
 *
 * الملف بيتبني من نفس الجداول اللي التقارير بتقرا منها — فمافيش رقم في الإكسل مش موجود في التقرير.
 */
object Excel {

    enum class Kind(val title: String, val note: String) {
        SALES("المبيعات", "كل فاتورة بيع ومرتجع في الفترة"),
        PURCHASES("المشتريات", "كل فاتورة شراء ومرتجع شراء في الفترة"),
        STATEMENT("كشف حساب", "كشف طرف واحد بالحركة والرصيد"),
        STOCK("المخزون", "الأصناف والكميات وأسعارها"),
        ITEMS("الأصناف", "بيع وتكلفة وربح كل صنف في الفترة"),
        PROFIT("صافي الربح", "سطور تقرير المبيعات والأرباح"),
        DEBTORS("العملاء اللي عليهم فلوس", "كل عميل عليه باقي، بإجمالي"),
    }

    /** ملف جاهز: الاسم اللي المستخدم هيشوفه + البايتات اللي بتتكتب. */
    data class File(val name: String, val bytes: ByteArray)

    fun file(
        db: BackupStore,
        kind: Kind,
        from: String,
        to: String,
        partyId: String? = null,
        /** **البوابة**: التصدير مدفوع — من غير تصريح مفيش ملف. */
        grant: PaidEntitlement,
        /**
         * تصدير **صافي الربح** محتاج تصريح الأرباح كمان: تصدير ملف الأرباح بيفتح أرقام الأرباح،
         * فما ينفعش تصريح Excel لوحده يفتحها.
         */
        profitGrant: PaidEntitlement? = null,
        /**
         * **`party_balances`** (عيب ٢٦): «كشف حساب» و«العملاء اللي عليهم فلوس» بيخرّجوا أرصدة.
         * تصريح Excel المدفوع مش إذن بعرض أرصدة حد — المفتاح لازم كمان.
         */
        balancesGrant: Boolean = false,
    ): File {
        require(grant.covers(PaidFeature.EXCEL)) { "تصدير Excel محتاج تصريح مدفوع للميزة دي." }
        if (kind == Kind.STATEMENT || kind == Kind.DEBTORS) {
            require(balancesGrant) { "أرصدة العملاء مقفولة لدورك — صاحب الحساب يفتحها من شاشة الصلاحيات." }
        }
        val sheets = when (kind) {
            Kind.SALES -> listOf(salesSheet(db, from, to, "المبيعات", listOf("cash_sale", "credit_sale", "sale_return")))
            Kind.PURCHASES -> listOf(salesSheet(db, from, to, "المشتريات", listOf("purchase", "purchase_return")))
            Kind.STATEMENT -> listOf(statementSheet(db, from, to, partyId))
            Kind.STOCK -> listOf(stockSheet(db))
            Kind.DEBTORS -> listOf(debtorsSheet(db))
            Kind.ITEMS -> listOf(itemsSheet(db, from, to))
            Kind.PROFIT -> {
                require(profitGrant != null && profitGrant.covers(PaidFeature.PROFIT)) {
                    "تصدير صافي الربح محتاج تصريح الأرباح كمان."
                }
                listOf(profitSheet(db, from, to, profitGrant))
            }
        }
        val bytes = Xlsx.workbook(sheets)
        return File(name(kind, from, to), bytes)
    }

    fun name(kind: Kind, from: String, to: String): String =
        "almandoub-" + kind.name.lowercase() + "-" + from + "_" + to + ".xlsx"

    private fun salesSheet(
        db: BackupStore,
        from: String,
        to: String,
        name: String,
        types: List<String>,
    ): Xlsx.Sheet {
        val marks = (1..types.size).joinToString(",") { "?" }
        val rows = db.reportRows(
            """SELECT COALESCE(number,''), COALESCE(cairo_day,''), COALESCE(type,''), COALESCE(party_name,''),
                      COALESCE(total,0), COALESCE(paid,0), COALESCE(discount,0), COALESCE(extra_charges,0)
               FROM invoices
               WHERE COALESCE(kept,1) = 1 AND cairo_day >= ? AND cairo_day <= ?
                 AND type IN ($marks)
               ORDER BY cairo_day, COALESCE(number_tail,0)""",
            listOf(from, to) + types,
        )
        // **المرتجع بالسالب** في أعمدة الفلوس: مجموع عمود «الإجمالي» = إجمالي المبيعات
        // في تقرير الأرباح (بيع - مرتجع) — مش جمع موجب بيكدب على المحاسب.
        val out = rows.map { r ->
            val type = (r[2] as? String) ?: ""
            val sign = if (type == "sale_return" || type == "purchase_return") -1.0 else 1.0
            listOf(
                (r[0] as? String) ?: "",
                (r[1] as? String) ?: "",
                Paper.typeLabel(type),
                (r[3] as? String) ?: "",
                Money.round2(num(r[4]) * sign),
                Money.round2(num(r[5]) * sign),
                Money.round2(num(r[6]) * sign),
                Money.round2(num(r[7]) * sign),
            )
        }
        val totals = listOf(
            "الإجمالي", "", "", "",
            Money.round2(out.sumOf { (it[4] as? Number)?.toDouble() ?: 0.0 }),
            Money.round2(out.sumOf { (it[5] as? Number)?.toDouble() ?: 0.0 }),
            Money.round2(out.sumOf { (it[6] as? Number)?.toDouble() ?: 0.0 }),
            Money.round2(out.sumOf { (it[7] as? Number)?.toDouble() ?: 0.0 }),
        )
        return Xlsx.Sheet(
            name,
            listOf("الرقم", "التاريخ", "النوع", "الطرف", "الإجمالي", "المدفوع", "الخصم", "الإضافات"),
            out + listOf(totals),
        )
    }

    private fun statementSheet(db: BackupStore, from: String, to: String, partyId: String?): Xlsx.Sheet {
        val st = partyId?.let { db.partyStatement(it, from, to) }
            ?: return Xlsx.Sheet("كشف حساب", listOf("ملاحظة"), listOf(listOf("اختار طرف الأول")))
        val rows = ArrayList<List<Any?>>()
        rows.add(listOf("رصيد افتتاحي", "", "", "", "", st.opening))
        for (r in st.rows) {
            rows.add(
                listOf(
                    r.date,
                    (if (r.isVoucher) "سند " else "") + r.label,
                    r.number,
                    r.effect,
                    "",
                    r.running,
                ),
            )
        }
        rows.add(listOf("الإجمالي", "", "", st.net, "", st.closing))
        return Xlsx.Sheet(
            "كشف " + st.name,
            listOf("التاريخ", "الحركة", "الرقم", "المبلغ", "", "الرصيد"),
            rows,
        )
    }

    private fun stockSheet(db: BackupStore): Xlsx.Sheet {
        val rows = ArrayList<List<Any?>>()
        var offset = 0
        while (true) {
            val page = db.itemsPage(offset, 500, null)
            if (page.isEmpty()) break
            for (p in page) {
                rows.add(
                    listOf(
                        p.name,
                        p.code ?: "",
                        p.unit ?: "",
                        p.stored,
                        p.onHand,
                        p.minQty,
                        db.salePrice(p.id),
                        p.status,
                    ),
                )
            }
            offset += page.size
            if (page.size < 500) break
        }
        return Xlsx.Sheet(
            "المخزون",
            listOf("الصنف", "الكود", "الوحدة", "المخزّن", "المتاح", "حد الطلب", "سعر البيع", "الحالة"),
            rows,
        )
    }

    /** **العملاء اللي عليهم فلوس**: نفس أرقام شاشة التقرير بالحرف، وإجمالي في آخر صف. */
    private fun debtorsSheet(db: BackupStore): Xlsx.Sheet {
        val list = db.pagePartiesFiltered(
            0, 200000,
            BackupStore.PartyFilter(kind = "customer", balance = "debtor", sort = "balance_desc"),
        )
        val rows = ArrayList<List<Any?>>()
        val shown = list.map { Money.round2(it.balance) }
        list.forEachIndexed { i, p -> rows.add(listOf<Any?>(p.name, p.phone ?: "", shown[i])) }
        rows.add(listOf<Any?>("الإجمالي", "", Money.round2(shown.sum())))
        return Xlsx.Sheet("العملاء اللي عليهم فلوس", listOf("العميل", "التليفون", "المستحق"), rows)
    }

    private fun itemsSheet(db: BackupStore, from: String, to: String): Xlsx.Sheet {
        val rows = db.itemReport(from, to, 100000).map { r ->
            listOf<Any?>(r.name, r.qty, r.sales, r.cost, r.profit)
        }
        return Xlsx.Sheet("الأصناف", listOf("الصنف", "الكمية", "البيع", "التكلفة", "الربح"), rows)
    }

    private fun profitSheet(db: BackupStore, from: String, to: String, grant: PaidEntitlement): Xlsx.Sheet {
        val sheet = Reports.profit(db, from, to, grant = grant)
        val rows = ArrayList<List<Any?>>()
        rows.add(listOf("من", dateText(sheet.from), "إلى", dateText(sheet.to)))
        rows.add(listOf("تاريخ الطباعة", sheet.printedAt))
        for (l in sheet.summary) {
            // الرقم بيتكتب **رقم** لو أمكن (من غير رمز العملة والفواصل) عشان يتجمع في Excel،
            // وأي سطر مش رقم بيتكتب نص زي ما هو.
            val raw = l.value.replace(Currency.suffix(), "").replace(",", "").replace("\u00A0", "").trim()
            rows.add(listOf(l.label, raw.toDoubleOrNull() ?: l.value))
        }
        return Xlsx.Sheet("صافي الربح", listOf("السطر", "القيمة"), rows)
    }

    private fun num(v: Any?): Double = (v as? Number)?.toDouble() ?: 0.0
}
