package com.almandoub.nativeapp

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **فاتورة جديدة أو تعديل فاتورة**. الشاشة بتجمع، والحساب كله في `BackupStore` — الشاشة مش بتحسب
 * أي رقم بنفسها (لا إجمالي ولا رصيد)، عشان ما يبقاش في البرنامج رقمين لنفس الحاجة.
 */
class NewInvoiceActivity : ChildActivity() {

    private companion object {
        const val CALCULATOR_REQUEST = 2041
        /** استيراد بنود من إكسل (`ImportActivity`). */
        const val IMPORT_REQUEST = 2042

        /** الإدخال بالصوت (`VoiceOrderActivity`). */
        const val VOICE_REQUEST = 2043
    }

    private lateinit var db: BackupStore
    private var invoiceId: String? = null
    private var type = "credit_sale"

    private lateinit var partyName: EditText
    private lateinit var discount: EditText
    private lateinit var extra: EditText
    private lateinit var paid: EditText
    private lateinit var notes: EditText
    private lateinit var footerNote: EditText

    /** **صف المندوب** — بيختفي في المشتريات ومرتجع الشراء (٢ يناير ٢٠٢٧). */
    private var repRowView: LinearLayout? = null

    /** **بنود تتحط في فاتورة جديدة** (`copyLines`) — نفس فكرة `copy` بس للبنود لوحدها. */
    private var copyLinesJson: String? = null
    /** **النسخ من فاتورة** — لازم يفضل متاح لـ`openDb` بعد ما الـcallback طلع بره `onCreate`. */
    private var copyFrom: String? = null
    /**
     * **بيع سريع**: بيتظبط مرة واحدة في `onCreate` من الـintent، وبيتقرا في `openDb` لما القاعدة
     * تجهز. حقل مش متغير محلي — الكود اللي بيفتح القاعدة بقى دالة لوحدها (`openDb`)، فالمتغير
     * المحلي في `onCreate` مش باين لها.
     */
    private var quickSale = false

    /** **شريط فشل فتح القاعدة** (٢ يناير ٢٠٢٧): مخفي لحد ما الفتح يفشل. */
    private var dbErrorBox: LinearLayout? = null
    private var dbErrorText: TextView? = null
    private lateinit var linesBox: LinearLayout
    private lateinit var totalView: TextView
    /** **شريط الفاتورة السفلي** (القطع · الإجمالي · أدوات · استيراد · صوت · باركود · دفع). */
    private lateinit var bottomBar: InvoiceBottomBar
    /** السكرول بتاع الصفحة — الشريط ثابت تحته، و«دفع»/«ملاحظة» بيوصلوا لخاناتهم بيه. */
    private lateinit var pageScroll: android.widget.ScrollView
    private lateinit var typeRow: LinearLayout
    /** عنوان الشاشة («فاتورة بيع» …) — بيتغيّر مع نوع المستند. */
    private lateinit var titleView: TextView
    /** صف الطرف — مخفي في «بيع سريع بدون عميل» وظاهر في «فاتورة باسم عميل». */
    private lateinit var partyRowView: LinearLayout
    /** الشريحتين: «بيع سريع بدون عميل» و«فاتورة باسم عميل». */
    private lateinit var quickChip: Button
    private lateinit var namedChip: Button
    /** صف الإضافة السريع: الصنف · الكمية · السعر. */
    private lateinit var inlineItem: EditText
    private lateinit var inlineQty: EditText
    private lateinit var inlinePrice: EditText
    /** نص «ضيف أصنافًا للفاتورة» — بيبان بس والجدول فاضي. */
    private lateinit var emptyHint: TextView
    private var partyId: String? = null
    /** **المندوب على الفاتورة** — نسبته ومبلغه الثابت بيتجمّدوا مع المستند وقت الحفظ. */
    private var repId: String? = null
    private var repName: String? = null
    private var repRate = 0.0
    private var repFixed = 0.0
    private lateinit var repView: TextView
    /** إجمالي الفاتورة المخزّن لما بنفتح للتعديل — البنود ممكن ما تساويش الرقم اللي اتحاسب عليه. */
    private var storedTotal: Double? = null
    /** هل المستخدم لمس البنود؟ لو لأ، الإجمالي المخزّن بيتحفظ زي ما هو. */
    private var linesDirty = false
    private lateinit var diffView: TextView
    private lateinit var refund: EditText
    private var refundRow: LinearLayout? = null
    private lateinit var refView: TextView
    private var refInvoiceId: String? = null
    /** معرّف الفاتورة الجديدة بيتولّد مرة واحدة — دوسة مكررة على «احفظ» ما تعملش فاتورتين. */
    private val newId = java.util.UUID.randomUUID().toString()
    private var saving = false
    /** بنعمّر مسودة محفوظة دلوقتي — ما نكتبش مسودة جديدة في نص التعمير. */
    private var restoringDraft = false
    /** المستخدم كتب في خانة المدفوع بنفسه؟ (صفر مكتوب ≠ خانة ما اتلمستش). */
    private var paidTouched = false
    /** **المستند المحفوظ**: نوعه وعلم مدفوعيته وأثره على رصيد الطرف — مرجع أي تغيير في التعديل. */
    private var loadedType: String? = null
    private var loadedRecorded: Boolean? = null
    private var loadedEffect: Double? = null
    /** دوس «احفظ» والقاعدة لسه بتفتح: بنكمّل أول ما تجهز بدل توست «جرّب تاني». */
    private var pendingSave = false
    private var extraRaw: String? = null
    /** مبلغ الإضافات وقت الفتح — لو المستخدم غيّره، أسماء السطور القديمة ما تفضلش معلّقة برقم قديم. */
    private var loadedExtra: Double? = null
    /** **نسبة الضريبة اللي الفاتورة دي بتتحسب بيها**: إعداد الشركة لجديدة، والمحفوظة على المستند لغيره. */
    private var taxRate = 0.0
    /** ضريبة المستند المحفوظة — بتفضل زي ما هي لو البنود ما اتلمستش. */
    private var storedTax: Double? = null
    /**
     * **الفاتورة الأصلية للمرتجع** (خصمها وإجماليها وضريبتها) و**اللي اترجع منها خلاص**:
     * المرتجع بياخد نصيبه من الخصم والضريبة بنسبة قيمة اللي رجع، مش الخصم كله ولا صفر.
     * نفس قواعد الويب (`new-invoice.tsx:1262-1302` و`tax.ts` `returnTaxShare`).
     */
    private var refOrig: BackupStore.RefInvoice? = null
    private var refPrev: BackupStore.ReturnTotals? = null
    /** حارس إعادة الدخول: بنكتب نصيب الخصم في الخانة من غير ما نلفّ على `recalc` تاني. */
    private var applyingShare = false
    /** آخر تحذير اتحسب في `recalc` — بيتحط في رسالة الحفظ عشان المستخدم يقراه قبل ما يأكد. */
    private var lastGuardText = ""
    /** المندوب عدّى حد الائتمان — الحفظ مقفول لحد ما يرجّع الكمية أو المالك يعدّل. */
    private var lastCreditBlock = false
    /** **تاريخ الفاتورة** (`yyyy-MM-dd` في القاهرة) — `null` يعني النهاردة. */
    private var invoiceDate: String? = null
    /** **تاريخ المستند مقفول؟** — في وضع التعديل بس (تاريخ المستند ما بيتغيّرش بعد الحفظ). */
    private var invoiceDateLocked = false
    private var dateView: TextView? = null
    private val partFields = LinkedHashMap<String, EditText>()

    private class Row(
        val productId: String?,
        val name: String,
        var unit: String?,
        var factor: Double,
        val qty: EditText,
        val price: EditText,
        val unitBtn: TextView?,
        /** مستويات الوحدة المتاحة للصنف من الأصغر للأكبر (حبة/باكت/شدة/كرتونة). */
        val levels: List<BackupStore.ProductUnit>,
        /** التكلفة المثبتة على السطر — بتتحفظ مع البند، مش بتتحسب من سعر النهاردة. */
        var unitCost: Double? = null,
        /** تكلفة القطعة الواحدة — تكلفة السطر = دي × معامل الوحدة. */
        val costPerPiece: Double? = null,
        /** سطر التكلفة تحت السطر — بيتحدّث لما الوحدة تتغيّر. */
        val hint: TextView? = null,
        /** تاريخ صلاحية البند — على الشراء بس، وفاضي معناه «مالوش تاريخ». */
        var expiry: String? = null,
        val expiryChip: TextView? = null,
        val expiryRow: LinearLayout? = null,
        /**
         * **السعر ده كتبه المستخدم بنفسه؟** التعديل اليدوي بيلغي التحديث التلقائي من عروض
         * الكميات **للسطر ده بس**، ومحدش يرجّعه غصب عنه. السطر اللي جاي من فاتورة محفوظة
         * سعره تاريخي، فبيبدأ «يدوي» كمان.
         */
        var priceManual: Boolean = false,
        /** إحنا اللي بنكتب السعر دلوقتي (مش المستخدم) — عشان ما نعلّمش السطر «يدوي» بالغلط. */
        var applying: Boolean = false,
        /** **خصم السطر**: نوعه وقيمته، وزرّه اللي بيفتح التعديل. */
        var discountKind: String? = null,
        var discountValue: Double = 0.0,
        var discBtn: TextView? = null,
        /** اسم عرض الكمية اللي اتطبق على السطر (لو جاء من عرض). */
        var promoName: String? = null,
        /** المستخدم عدّل خصم السطر بنفسه؟ ساعتها العروض ما بتلمسوش. */
        var discountManual: Boolean = false,
        /** السطر ده هدية من عرض على سطر تاني؟ (سعر صفر، ومش بياخد عروض ولا شرائح). */
        var isGift: Boolean = false,
        /** سطر الهدية بتاع السطر ده (لو عرضه هدية). */
        var giftRow: Row? = null,
        /** كارت السطر نفسه — عشان نقدر نشيل سطر الهدية من الشاشة. */
        var card: LinearLayout? = null,
        /** اسم الصنف. */
        var nameView: TextView? = null,
        /** **زرار «استعلام»**: التكلفة والمكسب ما يظهروش غير لما المستخدم يدوس. */
        var costShown: Boolean = false,
        /** نص مصدر سعر الشراء (مورد وتاريخ) — بيتعرض بدل التكلفة في المشتريات. */
        var costNote: String? = null,
        /** **سطر التشجيع** (ob-95): «ضيف ٣ قطع واستفد بخصم ٥٪» — مخفي لحد ما يحتاجه. */
        var promoHint: TextView? = null,
        /**
         * **توفير العرض على السطر** (ob-95): رقم العرض نفسه وقت تطبيقه. بيتحفظ على البند،
         * فتعديل الخصم بإيد المستخدم بعد كده ما بيزوّدش «التوفير من العروض».
         */
        var promoSaved: Double = 0.0,
    )

    private val rows = ArrayList<Row>()

    /** سطر «المتاح» لكل صنف في الفاتورة — بيتحدّث لما الشاشة تتفتح، مش مع كل دوسة. */
    private val availViews = HashMap<String, android.widget.TextView>()

    /** الرصيد المعروض لكل صنف (بالوحدة الصغرى) — بيتقرا مع «المتاح» وبيستخدمه تحذير الكمية. */
    private val availableQty = HashMap<String, Double>()

    /**
     * **مستويات وحدة الأصناف** اللي شفناها — بتتملى مرة واحدة مع قايمة المنتقي، فأول قراءة
     * للصنف بس بتلمس القاعدة. الخريطة على الـmain thread (مفيش خيوط لكل سطر).
     */
    /** جيل الصف السريع: نتيجة بحث قديمة ما تضيفش سطر بعد ما المستخدم كتب صنف تاني. */
    private var inlineGen = 0

    private val unitLevels: MutableMap<String, List<BackupStore.ProductUnit>> =
        java.util.concurrent.ConcurrentHashMap()

    private fun levelsOf(pid: String): List<BackupStore.ProductUnit> {
        // **خريطة آمنة بين الخيوط** (ob-111c): بتتكتب من خيط المنتقي وبتتقرا من خيط الواجهة.
        unitLevels[pid]?.let { return it }
        val v = try { db.units(pid) } catch (e: Throwable) { emptyList() }
        unitLevels[pid] = v
        return v
    }

    /** سطر التحذيرات تحت الإجمالي: بيع بأقل من التكلفة · كمية أكبر من المتاح. */
    private var warnView: TextView? = null

    /**
     * تحديث «المتاح» لكل سطور الفاتورة من القاعدة دلوقتي. بيتنادى مرة عند فتح الشاشة،
     * مش مع كل حرف — عشان الكتابة تفضل سريعة.
     */
    private fun refreshAvailable() {
        if (availViews.isEmpty()) return
        // **«المتاح» بيتحسب في الخلفية** (١ يناير ٢٠٢٧): أول قراءة للصنف بتوصل ٣٠٣ مللي على
        // بيانات مينا (٥٤ ألف بند)، ولو الفاتورة فيها ٨ سطور تبقى ثانيتين ونص على الـmain thread.
        // بناخد لقطة من اللي محتاجينه على الـUI thread، والحساب كله بره.
        val work = availViews.entries.map { it.key to it.value }
        val units = HashMap<String, String?>()
        for (r in rows) {
            val pid = r.productId ?: continue
            units[pid] = r.unit
        }
        Thread {
            val updates = ArrayList<Triple<android.widget.TextView, String, Boolean>>()
            val qtys = HashMap<String, Double>()
            for ((pid, view) in work) {
                val fresh = try { db.itemDetail(pid) } catch (e: Throwable) { null } ?: continue
                qtys[pid] = fresh.onHand
                val u = units[pid]?.takeIf { it.isNotBlank() } ?: "قطعة"
                // **مفكوك بالوحدات** زي القايمة والكارت — الرقم بالوحدة الصغرى واللافتة بوحدة
                // السطر كانوا بيعملوا «٥٤ كرتونة» وهي ٥٤ حبة (معامل ١٢).
                val levels = try { db.units(pid) } catch (e: Throwable) { emptyList() }
                updates.add(Triple(view, Paper.qtyWithUnits(fresh.onHand, levels, u), fresh.onHand <= 0.0))
            }
            if (updates.isEmpty()) return@Thread
            runOnUiThread {
                for ((pid, q) in qtys) availableQty[pid] = q
                for ((view, text, zero) in updates) {
                    view.text = "المتاح: " + text
                    view.setTextColor(if (zero) Tokens.textMuted else Tokens.textSecondary)
                }
            }
        }.start()
    }

    /**
     * **«المتاح: ٤ كرتونة و٦»** — الرصيد المعروض (المخزّن + حركة المستندات) مش خانة مخزّنة.
     *
     * **الشكل واحد في كل الشاشات** (`Paper.qtyWithUnits`): الرقم بالوحدة الصغرى واللافتة بوحدة
     * السطر كانوا بيعملوا «المتاح: ٥٤ كرتونة» على صنف معامله ١٢ — وهي ٥٤ حبة.
     *
     * **من غير خيوط ومن غير «…»**: مستويات الوحدة بتيجي جاهزة من اللي جاب الصف (`levels`)،
     * فالمنتقي بيكمّلها مرة واحدة مع القايمة (`unitLevels`)، وسطور الفاتورة بتقرا من نفس الخريطة
     * (أول قراءة للصنف بس)، و[refreshAvailable] بيحدّث الرصيد لسطور الفاتورة كلها في خيط واحد.
     * الصفر بلون هادي مش أحمر.
     */
    private fun availableLine(
        onHand: Double,
        unit: String?,
        productId: String? = null,
        levels: List<BackupStore.ProductUnit>? = null,
    ): android.widget.TextView {
        // مستويات الوحدة من الخريطة الجاهزة؛ أول مرة لصنف بتقرا مرة واحدة وتفضل محفوظة،
        // فمفيش استعلام متكرر ومفيش خيط لكل سطر.
        val lv = levels ?: productId?.let { levelsOf(it) } ?: emptyList()
        return android.widget.TextView(this).apply {
            text = "المتاح: " + Paper.qtyWithUnits(onHand, lv, unit?.takeIf { it.isNotBlank() } ?: "قطعة")
            textSize = Tokens.small
            setTextColor(if (onHand <= 0.0) Tokens.textMuted else Tokens.textSecondary)
        }
    }

    private val types = listOf(
        "credit_sale" to "بيع آجل",
        "cash_sale" to "بيع نقدي",
        "sale_return" to "مرتجع بيع",
        "purchase" to "مشتريات",
        "purchase_return" to "مرتجع شراء",
    )

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        invoiceId = intent.getStringExtra("id")
        // **نوع المستند من النداء** (٢ يناير ٢٠٢٧): بلاطة «فاتورة شراء» بتفتح الشاشة على النوع
        // ده من الأول بدل ما المندوب يغيّره كل مرة. أي نوع مش معروف بيترجع للافتراضي.
        if (invoiceId == null) {
            intent.getStringExtra("type")?.let { t ->
                if (t in setOf("cash_sale", "credit_sale", "purchase", "purchase_return", "sale_return")) type = t
            }
        }
        // **بوابة النوع**: عمل فاتورة بيع · مرتجع بيع · فاتورة شراء · مرتجع شراء — كل واحد بمفتاحه.
        // الفتح من بلاطة أو من أي مكان بيعدي من هنا، مش من البلاطة بس.
        if (invoiceId == null) {
            val (typeKey, typeLabel) = when (type) {
                "purchase" -> "purchase_invoices" to "فاتورة شراء"
                "purchase_return" -> "purchase_returns" to "مرتجع شراء"
                "sale_return" -> "sale_returns" to "مرتجع بيع"
                else -> "invoice_create" to "فاتورة بيع"
            }
            if (StoreInfo.blocked(this, typeKey, typeLabel)) return
        }
        // **بيع سريع**: نقدي + منتقي الصنف بيفتح لوحده بعد ما القاعدة تجهز — من غير دوسة زيادة.
        quickSale = invoiceId == null && intent.getBooleanExtra("quick", false)
        // **نسخ فاتورة**: نفس البنود والطرف، بس مستند جديد — من غير رقم ولا إجمالي ولا تاريخ محفوظ.
        copyFrom = if (invoiceId == null) intent.getStringExtra("copy") else null
        // **نسخ البنود لفاتورة جديدة** (أدوات ← «نسخ لفاتورة»): بنود المستند الحالي بتوصل هنا.
        copyLinesJson = if (invoiceId == null) intent.getStringExtra("copyLines") else null
        // **الشاشة الأول، والقاعدة بعدين** (١ يناير ٢٠٢٧): قبل كده كان `AndroidDb.get` بيتنادى
        // على الـmain thread قبل ما أي حاجة تترسم — ولما القاعدة تحتاج `migrate()` كامل
        // (٦.٣ ثانية على ١٠ آلاف فاتورة) البرنامج كان بيتجمّد قبل ما الشاشة تظهر أصلًا.
        // دلوقتي بنرسم على طول، والقاعدة بتيجي في الخلفية وتملأ اللي ناقص.
        try {
            buildUi()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
            return
        }
        openDb()
    }

    /**
     * **فتح القاعدة بره الـmain thread** — ومعاه فرع فشل ظاهر (٢ يناير ٢٠٢٧).
     *
     * قبل كده الفشل كان بيضيع: `db` يفضل مش متعبّي، المستخدم يكتب ويحفظ، `save()` تلاقي
     * القاعدة مش جاهزة فترجع من غير رسالة (ومعاها مسودة ما بتتحفظش) — يعني **حفظ صامت ميت**.
     * دلوقتي الخطأ بيبان في سطر أحمر فوق الشاشة، ومعاه زرار «إعادة المحاولة».
     */
    private fun openDb() {
        dbErrorBox?.visibility = View.GONE
        AndroidDb.getAsync(this, onReady = { store ->
            runOnUiThread {
                db = store
                try {
                    // **ملاحظة أسفل الفاتورة**: بتتحط دلوقتي — القاعدة موجودة، والملاحظة بتجي
                    // من إعداد الشركة. الشاشة كانت بتحاول تقراها قبل ما القاعدة تفتح فما كانتش تفتح.
                    // **الافتراضي ما يمسحش كلام المستخدم** (٢ يناير ٢٠٢٧): القاعدة بتفتح بعد
                    // الشاشة بـ٣٣٥ مللي–٥٫٣ ثانية، وأي كلام اتكتب في الفترة دي كان بيتمسح
                    // بالافتراضي. بنحط الافتراضي بس لو الخانة لسه فاضية — لو المستخدم كتب
                    // حاجة، كلامه هو اللي يفضل.
                    if (footerNote.text.isNullOrBlank()) {
                        footerNote.setText(InvoiceFooterNote.initialForNewInvoice(db.appSetting(InvoiceFooterNote.SETTING_KEY)))
                    }
                    // **النسبة من إعداد الشركة** — مفيش ١٤ محفورة في الكود، والافتراضي صفر.
                    taxRate = db.taxRate()
                    // **بيع سريع**: القاعدة جاهزة — نفتح منتقي الصنف على طول.
                    if (quickSale) pickProduct()
                    invoiceId?.let { load(it) }
                    // **بنود منسوخة**: بتتحط بنفس `addRow` (نفس مسار الإضافة) — الكمية والسعر
                    // اللي كانوا في المستند الأصلي، والسعر المكتوب هو اللي بيمشي.
                    copyLinesJson?.let { json ->
                        copyLinesJson = null
                        applyCopiedLines(json)
                    }
                    // **نسخ فاتورة**: بنحمّل البنود والطرف من المستند الأصلي، وبعدين بنمسح كل حاجة
                    // بتخليه «تعديل»: الرقم، الإجمالي المحفوظ، الضريبة المحفوظة، الأصل، والتاريخ.
                    val from = copyFrom
                    if (from != null) {
                        load(from)
                        invoiceId = null
                        storedTotal = null
                        storedTax = null
                        refInvoiceId = null
                        invoiceDate = null
                        // **المدفوع ما بيتنسخش**: النسخة مستند جديد مالوش سندات، فلو ورّثنا
                        // «مدفوع» من الأصل بيبقى رصيد الطرف ناقص من غير فلوس دخلت. بيتصفّر هنا
                        // زي الرقم والإجمالي بالظبط، والدفعات والكاش المرتجع كمان.
                        paid.setText("")
                        paidTouched = false
                        partFields.values.forEach { it.setText("") }
                        refund.setText("0")
                        linesDirty = true
                        dateView?.text = dateLabel()
                    }
                    refreshAvailable()
                    recalc()
                    if (pendingSave) { pendingSave = false; save() }
                    // **المسودة** (#40): بعد ما القاعدة تفتح، ولو الشاشة مش تعديل ولا نسخ ولا مرتجع.
                    // `invoiceId` بيفضل فاضي في «نسخ فاتورة» **بقصد**، فشرطه لوحده كان بيسأل
                    // «تكمّل مسودة قديمة؟» فوق الفاتورة المنسوخة، ولو المستخدم وافق تتمسح البنود
                    // المنسوخة. نفس الحاجة في المرتجع (`refInvoiceId`).
                    if (invoiceId == null && copyFrom == null && refInvoiceId == null) offerDraft()
                } catch (ignored: Throwable) {
                }
            }
        }, onError = { e ->
            runOnUiThread { showDbOpenError(e) }
        })
    }

    /** رسالة الفشل: نفس شكل الرئيسية — سبب مختصر، وتأكيد إن البيانات ما اتلمستش. */
    private fun showDbOpenError(e: Throwable) {
        val detail = (e.javaClass.simpleName + ": " + (e.message ?: "")).take(300)
        dbErrorText?.text =
            "القاعدة مش بتفتح — الحفظ مش هيشتغل. بياناتك زي ما هي.\n$detail"
        dbErrorBox?.visibility = View.VISIBLE
    }

    /**
     * **القاعدة لسه بتيجي؟ بنأجّل الحفظ لما تجهز** — قاعدة مينا: مفيش شاشة تحميل ومفيش
     * «جرّب تاني بعد لحظة» على شاشة الفاتورة. الشاشة بتفتح كاملة، والحفظ بيستنى ثانية.
     */
    private fun dbReady(): Boolean {
        if (::db.isInitialized) return true
        pendingSave = true
        return false
    }

    /**
     * **حارس المنتقيات** (٢ يناير ٢٠٢٧): «اختر» و«أضف صنف» كانوا بيستخدموا [dbReady]، وهي
     * بتحجز حفظ (`pendingSave = true`) كأثر جانبي. النتيجة: دوسة على «اختر» قبل ما القاعدة
     * تجهز = مفيش منتقي، مفيش رسالة، **وفي نفس الوقت حفظ محجوز** — وأول ما القاعدة تجهز
     * `save()` بتتنفذ لوحدها وتطلع «الفاتورة مالهاش أصناف» من غير ما حد داس حفظ.
     * هنا بنقول للمستخدم القاعدة لسه بتفتح، ومنحجزش أي حاجة.
     */
    private fun dbReadyForPicker(): Boolean {
        if (::db.isInitialized) return true
        android.widget.Toast.makeText(this, "القاعدة لسه بتفتح — ثانية وجرّب تاني", android.widget.Toast.LENGTH_SHORT).show()
        return false
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        // **بنود مستوردة من إكسل**: بترجع JSON، وبتدخل بنفس `addRow` بتاع الإضافة اليدوية.
        if (requestCode == VOICE_REQUEST) {
            if (resultCode == RESULT_OK) applyVoiceLine(data?.getStringExtra(VoiceOrderActivity.EXTRA_LINE))
            return
        }
        if (requestCode == IMPORT_REQUEST) {
            if (resultCode == RESULT_OK) applyImportedLines(data?.getStringExtra(ImportActivity.EXTRA_LINES))
            return
        }
        if (requestCode != CALCULATOR_REQUEST || resultCode != RESULT_OK) return
        val viewId = data?.getIntExtra(CalculatorActivity.EXTRA_TARGET_VIEW_ID, View.NO_ID) ?: View.NO_ID
        val value = data?.getStringExtra(CalculatorActivity.EXTRA_RESULT_VALUE) ?: return
        if (viewId != View.NO_ID) findViewById<EditText>(viewId)?.setText(value)
    }

    /**
     * **بنود من إكسل إلى سطور الفاتورة**: كل سطر بيدخل من `addRow` (نفس مسار الإضافة اليدوية)،
     * وبعدها `recalc` بيحدّث الإجمالي والتحذيرات.
     *
     * **قرار مينا (١ يناير ٢٠٢٧، ٥:٣٢ م)**: الأصناف والكميات من الملف، **والسعر من محرّك
     * التسعير المفعّل** — نفس اللي بيحصل لما يختار الصنف بإيده: على البيع قايمة العميل ←
     * آخر سعر اتباع للعميل ده ← سعر الصنف، وعلى الشراء آخر شراء من نفس المورد ← آخر شراء من
     * أي مورد ← تكلفة الكارت. فالسطر بيدخل `manual = false`، وشريحة الكمية وعروض الكميات
     * بتشتغل عليه زي أي سطر عادي.
     *
     * **الاستثناء**: لو المحرّك ما لاقاش سعر (صفر/فاضي)، السطر بياخد سعر الملف بدل ما يفضل صفر.
     */
    /**
     * **سطر من الصوت** (٢ يناير ٢٠٢٧): بيدخل الفاتورة للمراجعة، مش بيتحفظ. الكمية والسعر
     * اللي المستخدم أكّدهم في شاشة التأكيد — مش اللي اتسمع.
     */
    private fun applyVoiceLine(json: String?) {
        if (json.isNullOrBlank()) return
        val o = try { org.json.JSONObject(json) } catch (e: Throwable) { return }
        val name = o.optString("name", "").trim()
        if (name.isEmpty()) return
        val qty = o.optDouble("qty", 1.0).let { if (it > 0) it else 1.0 }
        val price = if (o.has("price")) o.optDouble("price", 0.0) else null
        // **نفس مسار الإضافة اليدوية**: الصنف بالاسم من القاعدة لو موجود (وبالتالي وحدته
        // وسعره)، وإلا سطر بالاسم اللي اتقال وبالسعر اللي المستخدم أكّده.
        val buying = type == "purchase" || type == "purchase_return"
        // **البحث في الخلفية** (ob-111d): `itemsPage` بتنادي `ensureItemIndex` — ٢٫٦ ثانية على
        // الكمبيوتر على ٢٠٠ ألف صنف (٨–٢٠ ثانية على تليفون) على خيط الواجهة = ANR.
        Thread {
            val found = try { db.itemsPage(0, 5, name).firstOrNull() } catch (e: Throwable) { null }
            // **السعر**: اللي المستخدم أكّده في شاشة التأكيد هو الأول؛ ولو سابه فاضي بنجيب نفس
            // سعر المنتقي (بيع: قايمة العميل ← آخر بيع ← سعر الصنف · شراء: آخر شراء ← كارت الصنف).
            val startPrice = price ?: when {
                found == null -> 0.0
                buying -> try { db.purchaseStartPrice(found.id, partyId).price } catch (e: Throwable) { 0.0 }
                else -> try { db.suggestedPrice(partyId, found.id) ?: db.salePrice(found.id) } catch (e: Throwable) { 0.0 }
            }
            runOnUiThread {
                if (isFinishing) return@runOnUiThread
                if (found != null) {
                    addRow(found.id, found.name, found.unit, startPrice, code = found.code, qty = qty)
                } else {
                    addRow(null, name, null, startPrice, qty = qty)
                }
                recalc()
            }
        }.start()
    }

    private fun applyImportedLines(json: String?) {
        if (json.isNullOrBlank()) return
        if (!this::db.isInitialized) {
            Tokens.dialog(this)
                .setMessage("القاعدة لسه بتفتح — جرّب الاستيراد تاني بعد لحظة.")
                .setPositiveButton("تمام", null)
                .show()
            return
        }
        // **قراءة الـJSON بس على خيط الواجهة** — مفيش أي استعلام قاعدة هنا.
        val raw = ArrayList<ImportedLine>()
        try {
            val arr = org.json.JSONArray(json)
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val name = o.optString("name", "")
                if (name.isBlank()) continue
                raw.add(
                    ImportedLine(
                        productId = o.optString("product_id", "").ifBlank { null },
                        name = name,
                        // **الكمية من الملف** (قرار مينا ٥:٣٢) — كانت بتتسقط والبرنامج يحط ١.
                        qty = o.optDouble("qty", 1.0).takeIf { it > 0.0 } ?: 1.0,
                        filePrice = o.optDouble("price", 0.0),
                        discount = o.optDouble("discount_percent", 0.0),
                    )
                )
            }
        } catch (e: Throwable) {
            return
        }
        if (raw.isEmpty()) return
        // **حماية تانية** (قرار مينا، ١ يناير ٢٠٢٧): شاشة الاستيراد بتمنع فوق ١٠٠٠ سطر، وهنا بنمنع
        // كمان لو السطور وصلت من مسار تاني — فاتورة بآلاف السطور بتعلّق الشاشة.
        if (raw.size > 1000) {
            Tokens.dialog(this)
                .setMessage("الفاتورة أكبر من ١٠٠٠ سطر — قسّم الملف.")
                .setPositiveButton("تمام", null)
                .show()
            return
        }
        // **السعر والتكلفة لكل سطر بيتحسبوا في الخلفية** (مراجع ٢، ١ يناير ٢٠٢٧): ملف ٥٠٠٠ سطر =
        // آلاف الاستعلامات، ولو حصلوا جوه `onActivityResult` الشاشة بتعلّق. `addRow` بس لازم
        // يفضل على خيط الواجهة لأنه بيبني Views.
        val progress = android.app.ProgressDialog.show(this, "", "بيضيف " + raw.size + " بند…", true, false)
        Thread {
            val sale = saleSide()
            val resolved = ArrayList<ImportedLine>(raw.size)
            val noPrice = ArrayList<String>()
            for (l in raw) {
                // **سعر المحرّك** بنفس ترتيب شاشة الإضافة، وسعر الملف احتياطي لو مفيش سعر.
                var price = l.filePrice
                var unitCost: Double? = null
                var note: String? = null
                val pid = l.productId
                try {
                    if (pid != null) {
                        if (sale) {
                            val engine = db.suggestedPrice(partyId, pid) ?: db.salePrice(pid)
                            if (engine > 0) price = engine
                            // **التكلفة تتثبت مع البند** زي مسار الاختيار اليدوي، وإلا الربح وهمي.
                            val cost = db.lineUnitCost(type, pid, 1.0, price, null)
                            unitCost = cost
                            note = if (cost > 0) {
                                "التكلفة المسجّلة: ${Paper.money(cost)}"
                            } else {
                                "من غير تكلفة — اكتب تكلفة الصنف في كارت الصنف أو سجّل شراءه"
                            }
                        } else {
                            val start = db.purchaseStartPrice(pid, partyId)
                            if (start.price > 0) price = start.price
                            note = when (start.source) {
                                "same_supplier" -> "آخر شراء من ${start.supplier ?: "المورد"} · " + Paper.money(start.price)
                                "any_supplier" -> "مفيش شراء من المورد ده — آخر شراء من ${start.supplier ?: "مورد تاني"} · " + Paper.money(start.price)
                                "card" -> "مفيش شراء سابق للصنف — السعر من كارت الصنف"
                                else -> "مفيش شراء سابق ولا تكلفة على الكارت — السعر من الملف"
                            }
                        }
                    }
                } catch (e: Throwable) {
                    // **سطر واحد ما يوقفش الملف كله**: السطر بيفضل بسعر الملف والاسم بيتقال.
                    if (noPrice.size < 5) noPrice.add(l.name)
                }
                resolved.add(l.copy(price = price, unitCost = unitCost, note = note))
            }
            runOnUiThread {
                progress.dismiss()
                if (isFinishing || isDestroyed) return@runOnUiThread
                var added = 0
                for (l in resolved) {
                    addRow(
                        productId = l.productId,
                        name = l.name,
                        unit = null,
                        price = l.price,
                        factor = 1.0,
                        unitCost = l.unitCost,
                        costNote = l.note,
                        discountKind = if (l.discount > 0) "percent" else null,
                        discountValue = l.discount,
                        qty = l.qty,
                    )
                    added++
                }
                if (added > 0) recalc()
                if (noPrice.isNotEmpty()) {
                    Tokens.dialog(this)
                        .setMessage("مش قادر أجيب سعر التسعير لـ: " + noPrice.joinToString(" · ") + "\nالسطور دي نزلت بسعر الملف.")
                        .setPositiveButton("تمام", null)
                        .show()
                }
            }
        }.start()
    }

    /** سطر مستورد قبل ما سعره يتحسب — بيانات بس، من غير Views. */
    private class ImportedLine(
        val productId: String?,
        val name: String,
        val qty: Double,
        val filePrice: Double,
        val discount: Double,
        val price: Double = filePrice,
        val unitCost: Double? = null,
        val note: String? = null,
    ) {
        fun copy(price: Double, unitCost: Double?, note: String?): ImportedLine =
            ImportedLine(productId, name, qty, filePrice, discount, price, unitCost, note)
    }

    private fun openCalculator(field: EditText) {
        if (field.id == View.NO_ID) field.id = View.generateViewId()
        startActivityForResult(
            Intent(this, CalculatorActivity::class.java)
                .putExtra(CalculatorActivity.EXTRA_INITIAL_VALUE, field.text.toString())
                .putExtra(CalculatorActivity.EXTRA_TARGET_VIEW_ID, field.id),
            CALCULATOR_REQUEST,
        )
    }

    /**
     * **لوحة الأدوات** (شكل مينا): ٦ خانات ٣×٢ — PDF · طباعة · حاسبة · نسخ لفاتورة ·
     * استعلام سعر · ملاحظة.
     *
     * اللي ليه سلوك موجود في الشاشة بيتوصل بيه (الحاسبة · الملاحظة). واللي لسه مش موجود
     * (PDF · طباعة · نسخ لفاتورة · استعلام سعر) بيقول «لسه» بدل ما يخمّن.
     */
    private fun showToolsPanel() {
        val notYet = { what: String ->
            android.widget.Toast.makeText(this, "$what لسه مش متاح في النسخة دي", android.widget.Toast.LENGTH_SHORT).show()
        }
        val tools = ArrayList<InvoiceBottomBar.Tool>()
        // **الترتيب اللي مينا اختاره** (٢ يناير ٢٠٢٧): حاسبة · طباعة · PDF · ملاحظة · استعلام سعر
        // · نسخ لفاتورة — والطباعة والـPDF خانتين منفصلتين مش واحدة.
        tools.add(InvoiceBottomBar.Tool("حاسبة", R.drawable.ic_calculator) { openCalculatorStandalone() })
        tools.add(InvoiceBottomBar.Tool("طباعة", R.drawable.ic_printer) { printCurrent() })
        tools.add(InvoiceBottomBar.Tool("PDF", R.drawable.ic_pdf) { sharePdf() })
        // **«نسخ لفاتورة» مخفي على المرتجعات** (زي القديم: `copyLines` في new-invoice.tsx) —
        // نسخ بنود مرتجع لفاتورة بيع بيقلب معنى الأرقام.
        tools.add(InvoiceBottomBar.Tool("ملاحظة", R.drawable.ic_note) {
            if (::footerNote.isInitialized) {
                scrollToView(footerNote)
                footerNote.requestFocus()
            }
        })
        // **`purchase_cost`**: استعلام السعر بيكشف أسعار الشراء والتكلفة.
        if (StoreInfo.can(this, "purchase_cost")) {
            tools.add(InvoiceBottomBar.Tool("استعلام سعر", R.drawable.ic_search_price) { priceQueryPick() })
        }
        if (!isReturn(type)) {
            tools.add(InvoiceBottomBar.Tool("نسخ لفاتورة", R.drawable.ic_copy) { copyLines() })
        }
        bottomBar.showTools(tools)
    }

    /**
     * **الفاتورة المحفوظة** اللي الأدوات بتشتغل عليها — `null` لو الشاشة فاتورة جديدة لسه
     * ما اتحفظتش. الطباعة والـPDF والنسخ كلهم بيشتغلوا على مستند محفوظ برقمه.
     */
    private fun savedDetail(): BackupStore.InvoiceDetail? {
        val id = invoiceId ?: return null
        return try {
            db.invoiceDetail(id)
        } catch (e: Throwable) {
            null
        }
    }

    /** **مشاركة PDF**: نفس ورقة الطباعة (`Paper.printHtml`) بنفس مسار `PdfShare` بتاع شاشة الفاتورة. */
    private fun sharePdf() {
        val detail = savedDetail()
        if (detail == null) {
            android.widget.Toast.makeText(this, "احفظ الفاتورة الأول — الـPDF بيطلع من مستند محفوظ", android.widget.Toast.LENGTH_SHORT).show()
            return
        }
        PdfShare.share(this, Paper.printHtml(detail, PaperSettings.ctx(this)), "invoice-" + detail.number, "مشاركة PDF")
    }

    /** **طباعة**: نفس مسار شاشة الفاتورة — طابعة المندوب (حراري) بنفس `PrintAction`. */
    private fun printCurrent() {
        val detail = savedDetail()
        if (detail == null) {
            android.widget.Toast.makeText(this, "احفظ الفاتورة الأول — الطباعة من مستند محفوظ", android.widget.Toast.LENGTH_SHORT).show()
            return
        }
        val config = com.almandoub.nativeapp.printing.PrinterStore.config(this)
        com.almandoub.nativeapp.printing.PrintAction.print(
            this,
            com.almandoub.nativeapp.printing.Receipts.invoice(detail, StoreInfo.name(this), StoreInfo.phone(this), config.logo),
        )
    }

    /**
     * **نسخ لفاتورة**: في القديم (`src/.../new-invoice.tsx:6483-6507` — `copyLines`) معناها
     * **نسخ بنود الفاتورة دي لفاتورة جديدة**، مش نسخ المستند كله.
     *
     * الـnative فيه نسخ **المستند** كله بس (extra `"copy"`)، ومفيش ميكانيزم لنسخ البنود لوحدها —
     * فمش هخمّن: الزرار بيقول كده لحد ما نضيف extra `copyLines` بنفس فكرة `copy`.
     */
    private fun copyLines() {
        if (rows.isEmpty()) {
            android.widget.Toast.makeText(this, "مفيش بنود تتنسخ", android.widget.Toast.LENGTH_SHORT).show()
            return
        }
        startActivity(
            Intent(this, NewInvoiceActivity::class.java)
                .putExtra("type", type)
                .putExtra("copyLines", currentLinesJson()),
        )
    }

    /** **استعلام سعر**: اختار صنف من القايمة وشوف كل مرة اشتريته فيها (`PriceQuery`). */
    private fun priceQueryPick() {
        if (!dbReadyForPicker()) return
        // **القراءة في الخلفية** (ob-111d): نفس المسار — أول استخدام بيبني فهرس الأصناف.
        Thread {
            val page = try {
                db.itemsPage(0, 60, null)
            } catch (e: Throwable) {
                emptyList<BackupStore.ItemRow>()
            }
            runOnUiThread {
                if (isFinishing) return@runOnUiThread
                if (page.isEmpty()) {
                    android.widget.Toast.makeText(this, "مفيش أصناف مسجلة", android.widget.Toast.LENGTH_SHORT).show()
                    return@runOnUiThread
                }
                Tokens.dialog(this).setTitle("استعلام سعر — اختار صنف")
                    .setItems(page.map { it.name }.toTypedArray()) { _, which ->
                        val item = page[which]
                        PriceQuery.show(this, db, item.id, item.name)
                    }.show()
            }
        }.start()
    }

    /**
     * **إضافة من الصف السريع**: بيحلّ النص لصنف (باركود ← كود/اسم بالظبط ← نتيجة وحيدة)،
     * والسعر التلقائي **نفس سطر المنتقي بالحرف** (`suggestedPrice ?: salePrice`)،
     * والكمية اللي في الخانة (افتراضي ١). لو فيه أكتر من احتمال بيفتح المنتقي بالنص.
     */
    private fun addFromInlineRow() {
        if (!dbReadyForPicker()) return
        val text = inlineItem.text.toString().trim()
        if (text.isEmpty()) {
            android.widget.Toast.makeText(this, "اكتب اسم الصنف أو كوده", android.widget.Toast.LENGTH_SHORT).show()
            return
        }
        val qty = Tokens.parseNumber(inlineQty.text.toString()) ?: 1.0
        if (qty <= 0.0) {
            android.widget.Toast.makeText(this, "الكمية لازم تكون أكبر من صفر", android.widget.Toast.LENGTH_SHORT).show()
            return
        }
        val typed = Tokens.parseNumber(inlinePrice.text.toString()) ?: 0.0
        val mine = ++inlineGen
        // **حلّ النص والباركود في الخلفية** (ob-111d): `resolveItem` بتنادي `itemsPage` →
        // `ensureItemIndex`، وأول مسحة باركود بعد استعادة كتالوج كبير كانت بتوقف الشاشة.
        Thread {
            val item = resolveItem(text)
            if (item == null) {
                runOnUiThread { if (mine == inlineGen && !isFinishing) pickProduct(text) }
                return@Thread
            }
            // **نفس تفريع المنتقي بالحرف**: الشراء بيبدأ بسعر الشراء مش بسعر البيع — وإلا التكلفة
            // اللي بتتخزن على الصنف تبقى سعر البيع والفاتورة على المورد تطلع بضعف المبلغ.
            val suggested = try {
                if (type == "purchase" || type == "purchase_return") {
                    db.purchaseStartPrice(item.id, partyId).price
                } else {
                    db.suggestedPrice(partyId, item.id) ?: db.salePrice(item.id)
                }
            } catch (e: Throwable) {
                0.0
            }
            val price = if (typed > 0.0) typed else suggested
            val cost = try { db.lineUnitCost(type, item.id, qty, price, null) } catch (e: Throwable) { 0.0 }
            runOnUiThread {
                if (mine != inlineGen || isFinishing) return@runOnUiThread
                addRow(
                    item.id,
                    item.name,
                    item.unit,
                    price,
                    unitCost = cost,
                    qty = qty,
                    onHand = item.onHand,
                    code = item.code,
                )
                inlineItem.setText("")
                inlineQty.setText("1")
                inlinePrice.setText("")
                recalc()
            }
        }.start()
    }

    /** **حلّ النص لصنف واحد**: الباركود الأول، وبعدين كود/اسم مطابق بالظبط، وبعدين نتيجة وحيدة. */
    private fun resolveItem(text: String): BackupStore.ItemRow? {
        // **`db.byBarcode` بترجّع `BarcodeHit`** (id · name · unit · salePrice · matches) مش
        // `ItemRow`. و`matches` بيقول كام صنف شايل نفس الباركود — لو أكتر من واحد **مش بناخد
        // أول واحد ونسكت**، بنسيبها للمنتقي يختار.
        val hit = try { db.byBarcode(text) } catch (ignored: Throwable) { null }
        if (hit != null && hit.matches <= 1) {
            val byName = try { db.itemsPage(0, 6, hit.name) } catch (e: Throwable) { emptyList<BackupStore.ItemRow>() }
            byName.firstOrNull { it.id == hit.id }?.let { return it }
        }
        val hits = try {
            db.itemsPage(0, 6, text)
        } catch (e: Throwable) {
            emptyList<BackupStore.ItemRow>()
        }
        hits.firstOrNull { it.name.trim() == text || it.code?.trim() == text }?.let { return it }
        return hits.singleOrNull()
    }

    /** **بنود منسوخة من فاتورة تانية** (`copyLines`): بترجع تتضاف بنفس `addRow`. */
    private fun applyCopiedLines(json: String) {
        try {
            val arr = org.json.JSONArray(json)
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val name = o.optString("name")
                if (name.isBlank()) continue
                addRow(
                    o.optString("productId").takeIf { it.isNotBlank() },
                    name,
                    o.optString("unit").takeIf { it.isNotBlank() },
                    o.optDouble("price", 0.0),
                    factor = o.optDouble("factor", 1.0),
                    qty = o.optDouble("qty", 1.0),
                    manual = true,
                    code = o.optString("code").takeIf { it.isNotBlank() },
                )
            }
        } catch (ignored: Throwable) {
        }
        recalc()
    }

    /** **بنود الفاتورة الحالية كـJSON** — للـ`copyLines` في «أدوات ← نسخ لفاتورة». */
    private fun currentLinesJson(): String {
        val arr = org.json.JSONArray()
        for (r in rows) {
            val o = org.json.JSONObject()
            o.put("productId", r.productId ?: "")
            o.put("name", r.name)
            o.put("unit", r.unit ?: "")
            o.put("factor", r.factor)
            o.put("qty", Tokens.parseNumber(r.qty.text.toString()) ?: 0.0)
            o.put("price", Tokens.parseNumber(r.price.text.toString()) ?: 0.0)
            arr.put(o)
        }
        return arr.toString()
    }

    /** **يوصّل السكرول لخانة** — عشان أزرار الشريط توصّل لخاناتها بدل ما تعمل حاجة تانية. */
    private fun scrollToView(target: View) {
        if (!::pageScroll.isInitialized) return
        pageScroll.post { pageScroll.smoothScrollTo(0, target.top) }
    }

    /** حاسبة مستقلة من جنب الملاحظة: مفيش خانة هدف، فمفيش كتابة نتيجة على أي خانة. */
    private fun openCalculatorStandalone() {
        startActivityForResult(
            Intent(this, CalculatorActivity::class.java)
                .putExtra(CalculatorActivity.EXTRA_INITIAL_VALUE, "")
                .putExtra(CalculatorActivity.EXTRA_TARGET_VIEW_ID, View.NO_ID),
            CALCULATOR_REQUEST,
        )
    }


    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(16), dp(16), dp(16))
        }
        // **العنوان زي الصورة**: اسم نوع المستند («فاتورة بيع») وسهم رجوع على الشمال.
        val titleRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = android.view.Gravity.CENTER_VERTICAL
            setPadding(0, 0, 0, dp(10))
        }
        titleRow.addView(TextView(this).apply {
            text = "›"
            textSize = 26f
            setTextColor(Tokens.textPrimary)
            setPadding(dp(10), 0, dp(10), 0)
            setOnClickListener { finish() }
        })
        titleView = TextView(this).apply {
            text = Paper.typeLabel(type)
            textSize = 20f
            setTextColor(Tokens.textPrimary)
            setTypeface(Fonts.weight(this@NewInvoiceActivity, Fonts.BOLD))
        }
        titleRow.addView(titleView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(titleRow)

        // **فشل فتح القاعدة** (٢ يناير ٢٠٢٧): بيتعرض بس لو الفتح فشل — وفيه زرار إعادة محاولة.
        dbErrorBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
        }
        dbErrorText = TextView(this).apply {
            textSize = 13f
            setTextColor(Tokens.negative)
            setPadding(0, dp(4), 0, dp(4))
        }
        dbErrorBox!!.addView(dbErrorText)
        dbErrorBox!!.addView(Tokens.action(this, "إعادة المحاولة").apply {
            textSize = 13f
            setOnClickListener { openDb() }
        })
        root.addView(dbErrorBox)

        // النوع
        typeRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for ((key, label) in types) {
            // **زر نوع من الثيم**: المختار تيل أساسي، والباقي ورقي بحد — مش أزرار أندرويد الرمادية.
            val b = Tokens.action(this, label, primary = key == type).apply {
                textSize = 11f
                setOnClickListener {
                    type = key
                    paintTypes()
                }
            }
            typeRow.addView(b, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(2), 0, dp(2), 0) })
        }
        root.addView(typeRow)

        // **شريحتين زي الصورة**: «بيع سريع بدون عميل» (مليانة = المختارة) و«فاتورة باسم عميل».
        // «بيع سريع» بيخبّي خانة الطرف ويفتح منتقي الصنف على طول؛ «باسم عميل» بيوري الخانة ويفتح المنتقي.
        val modeRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(0, dp(2), 0, dp(6))
        }
        quickChip = Tokens.action(this, "بيع سريع بدون عميل", primary = true)
        namedChip = Tokens.action(this, "فاتورة باسم عميل", primary = false)
        modeRow.addView(quickChip, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(4) })
        modeRow.addView(namedChip, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(modeRow)

        // **التاريخ** فوق زي الصورة: عنوان + خانة بأيقونة تقويم.
        root.addView(TextView(this).apply { text = "التاريخ"; textSize = 13f; setTextColor(Tokens.textSecondary); setPadding(0, dp(6), 0, dp(2)) })
        // **تاريخ المستند ثابت بعد الحفظ** (قرار محاسبي، مؤكد ٢ يناير ٢٠٢٧): في وضع التعديل
        // الخانة **مقفولة** ومكتوب جنبها السبب — بدل ما المستخدم يغيّر التاريخ، والشاشة تقوله
        // اتغيّر، والمستند يتحفظ بالقديم.
        val editing = invoiceId != null
        val dateRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = android.view.Gravity.CENTER_VERTICAL
            background = Tokens.plate(this@NewInvoiceActivity, Tokens.surface, Tokens.border)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            isClickable = !editing
            if (!editing) setOnClickListener { pickInvoiceDate() }
            if (editing) alpha = 0.65f
        }
        invoiceDateLocked = editing
        dateView = TextView(this).apply {
            text = dateLabel()
            textSize = 14f
            setTextColor(Tokens.textPrimary)
        }
        dateRow.addView(dateView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        dateRow.addView(android.widget.ImageView(this).apply {
            setImageResource(R.drawable.ic_calendar)
            setColorFilter(Tokens.textSecondary)
            contentDescription = "التاريخ"
        }, LinearLayout.LayoutParams(dp(18), dp(18)))
        root.addView(dateRow)
        if (editing) {
            root.addView(TextView(this).apply {
                text = "تاريخ المستند ثابت — امسح الفاتورة واعمل واحدة جديدة لو محتاج تاريخ تاني."
                textSize = 11.5f
                setTextColor(Tokens.textMuted)
                setPadding(dp(4), dp(3), dp(4), dp(2))
            })
        }

        // الطرف
        partyRowView = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            visibility = View.GONE
        }
        partyName = Tokens.field(this).apply { hint = "اسم العميل أو المورد"; textSize = 14f }
        partyRowView.addView(partyName, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        partyRowView.addView(Tokens.action(this, "اختر").apply {
            text = "اختر"
            setOnClickListener { pickParty() }
        })
        root.addView(partyRowView)

        // **الشريحتين**: «بيع سريع» = بدون طرف + منتقي الصنف، و«باسم عميل» = خانة الطرف + منتقيها.
        quickChip.setOnClickListener {
            quickChip.background = Tokens.plate(this, Tokens.accent, Tokens.accentDark)
            quickChip.setTextColor(Tokens.surface)
            namedChip.background = Tokens.plate(this, Tokens.surface, Tokens.border)
            namedChip.setTextColor(Tokens.textPrimary)
            partyRowView.visibility = View.GONE
            // **«بيع سريع» معناها بدون طرف فعلًا**: فضّي الطرف المختار، وإلا فاتورة بيع سريع
            // بتتحفظ على عميل مخفي وتتحسب على رصيده.
            partyId = null
            partyName.setText("")
            pickProduct()
        }
        namedChip.setOnClickListener {
            namedChip.background = Tokens.plate(this, Tokens.accent, Tokens.accentDark)
            namedChip.setTextColor(Tokens.surface)
            quickChip.background = Tokens.plate(this, Tokens.surface, Tokens.border)
            quickChip.setTextColor(Tokens.textPrimary)
            partyRowView.visibility = View.VISIBLE
            pickParty()
        }

        // **صف الإضافة السريع** (شكل مينا، ٢ يناير ٢٠٢٧): الصنف · الكمية · السعر · «+ ضيف».
        // اختيار الصنف بالبحث/الباركود زي ما هو (`pickProduct`) — الصف ده طريقة إضافة تانية.
        root.addView(TextView(this).apply { text = "الصنف"; textSize = 13f; setTextColor(Tokens.textSecondary); setPadding(0, dp(8), 0, dp(2)) })
        inlineItem = Tokens.field(this).apply {
            hint = "اسم الصنف أو الكود أو امسح الباركود"
            textSize = 14f
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId == android.view.inputmethod.EditorInfo.IME_ACTION_DONE) { addFromInlineRow(); true } else false
            }
        }
        root.addView(inlineItem)

        val inlineLabels = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(0, dp(6), 0, dp(2))
        }
        inlineLabels.addView(TextView(this).apply { text = ""; textSize = 12f }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.2f))
        inlineLabels.addView(TextView(this).apply { text = "الكمية"; textSize = 12f; setTextColor(Tokens.textSecondary); gravity = Gravity.CENTER }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        inlineLabels.addView(TextView(this).apply { text = "السعر"; textSize = 12f; setTextColor(Tokens.textSecondary); gravity = Gravity.CENTER }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(inlineLabels)

        val inlineRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_VERTICAL
        }
        inlineQty = Tokens.field(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText("1")
            textSize = 14f
            gravity = Gravity.CENTER
            setOnEditorActionListener { _, _, _ -> addFromInlineRow(); true }
        }
        inlinePrice = Tokens.field(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            hint = "سعر"
            textSize = 14f
            gravity = Gravity.CENTER
            setOnEditorActionListener { _, _, _ -> addFromInlineRow(); true }
        }
        inlineRow.addView(Tokens.action(this, "+ ضيف", primary = true).apply {
            setOnClickListener { addFromInlineRow() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.2f).apply { marginEnd = dp(4) })
        inlineRow.addView(inlineQty, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(4) })
        inlineRow.addView(inlinePrice, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(inlineRow)

        // **المندوب** (اختياري): بيتحدد على الفاتورة، وعمولته بتتحسب وتتجمّد وقت الحفظ.
        val repRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        repRowView = repRow
        // **الزرار اتشال** (٢ يناير ٢٠٢٧، مينا): كان مكرر جنب السطر. السطر نفسه بيفتح المنتقي،
        // فالاختيار لسه ممكن من غير زرار زيادة على الشاشة.
        repView = TextView(this).apply {
            text = "المندوب: —"
            textSize = 14f
            setTextColor(Tokens.textBody)
            setPadding(0, dp(6), 0, dp(6))
            isClickable = true
            setOnClickListener { pickRep() }
        }
        repRow.addView(repView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(repRow)

        // الأصناف — **بعناوين أعمدة**: من غيرها الرقمين (كمية وسعر) بيبانوا رقمين بلا اسم،
        // ومينا قال «الكمية مش ظاهرة» وهو بيبص على ٥٫٠ | ٥٠٫٠ جانب بعض.
        root.addView(TextView(this).apply { text = "الأصناف"; textSize = 16f; setPadding(0, dp(8), 0, dp(4)) })
        val head = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        head.addView(TextView(this).apply {
            text = "الصنف"; textSize = 11f; setTextColor(Tokens.textFaint); gravity = android.view.Gravity.END
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.6f))
        head.addView(TextView(this).apply {
            text = "الكمية"; textSize = 11f; setTextColor(Tokens.textFaint); gravity = android.view.Gravity.CENTER
        }, LinearLayout.LayoutParams(dp(70), ViewGroup.LayoutParams.WRAP_CONTENT))
        head.addView(TextView(this).apply {
            text = "السعر"; textSize = 11f; setTextColor(Tokens.textFaint); gravity = android.view.Gravity.CENTER
        }, LinearLayout.LayoutParams(dp(88), ViewGroup.LayoutParams.WRAP_CONTENT))
        head.addView(TextView(this).apply {
            text = "الوحدة"; textSize = 11f; setTextColor(Tokens.textFaint); gravity = android.view.Gravity.CENTER
        }, LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.WRAP_CONTENT))
        head.addView(TextView(this).apply {
            text = "حذف"; textSize = 11f; setTextColor(Tokens.textFaint); gravity = android.view.Gravity.CENTER
        }, LinearLayout.LayoutParams(dp(48), ViewGroup.LayoutParams.WRAP_CONTENT))
        root.addView(head)
        linesBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        // **حالة فاضية**: «ضيف أصنافًا للفاتورة» — بتختفي أول ما يتحط أول صنف.
        emptyHint = TextView(this).apply {
            text = "ضيف أصنافًا للفاتورة"
            textSize = 14f
            setTextColor(Tokens.textFaint)
            gravity = android.view.Gravity.CENTER
            setPadding(0, dp(18), 0, dp(18))
        }
        linesBox.addView(emptyHint)
        root.addView(linesBox)
        // **المسح جوّه خانة البحث**: الأيقونة في الخانة نفسها (شوف `pickProduct`)،
        // مفيش زرار مسح لوحده جنبها.
        root.addView(Tokens.action(this, "أضف صنف").apply {
            setOnClickListener { pickProduct() }
        })
        // **بنود من إكسل** (١ يناير ٢٠٢٧): `ImportActivity.startForInvoice` كانت مكتوبة ومحدش
        // بيناديها، و`onActivityResult` هنا مكانش بيعرف غير الآلة الحاسبة — فالميزة ما كانتش
        // شغالة خالص. النوع بيتبعت مع الطلب عشان الصنف الجديد يعرف إيه سعر البيع وإيه التكلفة.
        root.addView(Tokens.action(this, "استورد بنود من إكسل").apply {
            setOnClickListener {
                val purchase = type == "purchase" || type == "purchase_return"
                ImportActivity.startForInvoice(
                    this@NewInvoiceActivity,
                    IMPORT_REQUEST,
                    if (purchase) "purchase" else "sale",
                )
            }
        })

        totalView = TextView(this).apply { textSize = 16f; setTextColor(Tokens.textPrimary); setPadding(0, dp(8), 0, dp(8)) }
        root.addView(totalView)
        // **التحذير تحت الإجمالي، مش نافذة فوق الشغل**: بيتحدّث مع كل حرف (شوف `recalc`)، وبيبان
        // بلون تحذير من غير ما يقفل حاجة — القرار للمستخدم، زي القديم.
        warnView = TextView(this).apply {
            textSize = Tokens.small
            setTextColor(Tokens.warningDark)
            setPadding(0, 0, 0, dp(8))
            visibility = View.GONE
        }
        root.addView(warnView)
        // **الفرق بين المخزّن ومجموع البنود بيتقال قبل أي لمسة** (قرار مينا ٣١/١٢).
        diffView = TextView(this).apply { textSize = 12f; setTextColor(Tokens.accent); visibility = View.GONE }
        root.addView(diffView)

        // الأرقام
        discount = numberField(root, "الخصم", withCalculator = true)
        extra = numberField(root, "إضافات")
        paid = numberField(root, "المدفوع", onEdit = { paidTouched = true }, withCalculator = true)

        // **طرق الدفع**: أكتر من طريقة في نفس الفاتورة، والمجموع هو المدفوع.
        root.addView(TextView(this).apply { text = "طرق الدفع"; textSize = 16f; setPadding(0, dp(8), 0, dp(4)) })
        for (m in listOf("نقدي", "إنستاباي", "محفظة", "تحويل", "شيك")) {
            partFields[m] = numberField(root, m) { paidTouched = true }
        }

        // **كاش رجع** (للمرتجع بس). تغييره بيحرّك الفلوس فعلًا: رصيد الطرف بيتظبط بالفرق،
        // والكاش بيتخصم من المحصّل، والمستند بيبان في الكشف سطرين (المستند + ردّ كاش).
        refund = numberField(root, "كاش رجع للعميل")
        refundRow = (refund.parent as LinearLayout)
        val refundNote = TextView(this).apply {
            text = "لو غيّرت الكاش هنا، رصيد العميل بيتحرك بالفرق والكاش بيتخصم من المحصّل — مش مجرد رقم على الورقة."
            textSize = 12f
            setTextColor(Tokens.textMuted)
            setPadding(8, 0, 8, 8)
        }
        refundRow?.addView(refundNote)

        // **الفاتورة الأصلية للمرتجع**
        val refRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        refView = TextView(this).apply { text = "الفاتورة الأصلية: —"; textSize = 14f }
        refRow.addView(refView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        refRow.addView(Tokens.action(this, "").apply {
            text = "اختر"
            setOnClickListener { pickRefInvoice() }
        })
        root.addView(refRow)
        notes = Tokens.field(this).apply { hint = "ملاحظات"; textSize = 14f }
        // **تاريخ الفاتورة** بقى فوق الشاشة (زي الصورة) — الشاشة بتقراه من `dateView`.
        root.addView(notes)
        footerNote = Tokens.field(this).apply {
            hint = "ملاحظة أسفل الفاتورة"
            textSize = 14f
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
            minLines = 2
            maxLines = 2
            // **مفيش قاعدة هنا** (P0، ١ يناير ٢٠٢٧): `buildUi` بترسم قبل `AndroidDb.getAsync`،
            // فأي `db.` جواها بترمي «lateinit property db has not been initialized» والشاشة
            // ما تفتحش خالص. الملاحظة الافتراضية بتتحط في الـcallback بعد ما القاعدة تجهز.
            setText("")
        }
        footerNote.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: android.text.Editable?) {
                val current = s?.toString().orEmpty()
                val normalizedLines = InvoiceFooterNote.normalize(current)
                if (current.count { it == '\n' } > 1) {
                    footerNote.removeTextChangedListener(this)
                    footerNote.setText(normalizedLines)
                    footerNote.setSelection(footerNote.text.length)
                    footerNote.addTextChangedListener(this)
                }
            }
        })
        root.addView(footerNote)
        // **الحاسبة مكانها لوحة «أدوات» بس** (قرار مينا، ٢ يناير ٢٠٢٧): كانت أربع مرات في
        // الشاشة (زرار تحت الملاحظة + جنب الخصم والمدفوع + جنب الكمية والسعر في السطر).

        root.addView(Tokens.action(this, "احفظ", primary = true).apply {
            setOnClickListener { save() }
        })

        // **شريط الفاتورة السفلي** (شكل مينا، ٢ يناير ٢٠٢٧): الشريط ثابت تحت، والصفحة بتسكرول
        // فوقه. الأزرار اللي ليها سلوك موجود بتتنادى زي ما هو؛ واللي لسه مش موجود بيقول كده
        // بدل ما يعمل حاجة مش متوقعة.
        bottomBar = InvoiceBottomBar(this).apply {
            onTools = { showToolsPanel() }
            onImport = {
                val purchase = type == "purchase" || type == "purchase_return"
                ImportActivity.startForInvoice(this@NewInvoiceActivity, IMPORT_REQUEST, if (purchase) "purchase" else "sale")
            }
            onBarcode = { scanBarcodeInto { code -> pickProduct(code) } }
            onVoice = {
                // **الإدخال بالصوت** (٢ يناير ٢٠٢٧): البوابة (مدفوع) والمايك والنت كلهم جوّه
                // الشاشة نفسها — الزرار بيفضل ظاهر وبيفتحها، واللي مقفول بيقول سببه.
                startActivityForResult(
                    android.content.Intent(this@NewInvoiceActivity, VoiceOrderActivity::class.java),
                    VOICE_REQUEST,
                )
            }
            onPay = {
                // **دفع**: بيوصل لخانة المدفوع وطرقها — نفس اللي على الشاشة، مفيش نافذة جديدة.
                if (::paid.isInitialized) {
                    scrollToView(paid)
                    paid.requestFocus()
                }
            }
        }
        pageScroll = ScrollView(this).apply { addView(root) }
        val page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            addView(pageScroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
            addView(bottomBar.view, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        setContentView(page)
        // **الرسم كله من غير قاعدة**: `recalc()` و`refreshAvailable()` بيقروا القاعدة،
        // فبيتنادوا في `getAsync` بعد ما القاعدة تجهز — مش هنا.
        paintTypes()
    }

    private fun numberField(parent: LinearLayout, label: String, withCalculator: Boolean = false, onEdit: (() -> Unit)? = null): EditText {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        row.addView(TextView(this).apply { text = label; textSize = 14f; setPadding(0, 0, dp(8), 0) })
        val e = Tokens.field(this).apply {
            id = View.generateViewId()
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            textSize = 14f
            setText("0")
            addTextChangedListener(object : android.text.TextWatcher {
                override fun afterTextChanged(s: android.text.Editable?) {
                    onEdit?.invoke()
                    recalc()
                }
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            })
        }
        row.addView(e, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        parent.addView(row)
        return e
    }

    /** «كاش رجع» و«الفاتورة الأصلية» بيظهروا على المرتجع بس، **وتاريخ الصلاحية على الشراء بس**. */
    private fun paintTypes() {
        val ret = isReturn(type)
        // **الألفاظ تتبع نوع الفاتورة** (٢ يناير ٢٠٢٧): «فاتورة باسم عميل» و«بيع سريع بدون عميل»
        // ملهاش معنى في فاتورة شراء — بتتقلب «مورد» و«شراء» مع أنواع الشراء.
        val buying = type == "purchase" || type == "purchase_return"
        if (::quickChip.isInitialized) {
            quickChip.text = if (buying) "شراء سريع بدون مورد" else "بيع سريع بدون عميل"
        }
        if (::namedChip.isInitialized) {
            namedChip.text = if (buying) "فاتورة باسم مورد" else "فاتورة باسم عميل"
        }
        // **المندوب مالوش لازمة في الشراء**: `Commission.counts` بيحسب البيع ومرتجع البيع بس،
        // و`repCommissions` نفس الحكاية — فعمولة أي مشتريات صفر ومفيش رقم بيتغيّر بإخفاء الصف.
        repRowView?.visibility = if (buying) View.GONE else View.VISIBLE
        refundRow?.visibility = if (ret) View.VISIBLE else View.GONE
        (refView.parent as? View)?.visibility = if (ret) View.VISIBLE else View.GONE
        for (r in rows) paintExpiry(r)
        if (::titleView.isInitialized) titleView.text = Paper.typeLabel(type)
        for (i in 0 until typeRow.childCount) {
            val key = types[i].first
            typeRow.removeViewAt(i)
            typeRow.addView(
                Tokens.action(this, types[i].second, primary = key == type).apply {
                    textSize = 11f
                    setOnClickListener {
                        type = key
                        paintTypes()
                    }
                },
                i,
                LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(2), 0, dp(2), 0) },
            )
        }
    }

    private fun paidValue(): Double =
        if (partFields.values.any { num(it) != 0.0 }) partFields.values.sumOf { num(it) } else num(paid)

    private fun isReturn(t: String) = t == "sale_return" || t == "purchase_return"

    private fun num(e: EditText): Double =
        e.text.toString().replace(",", "").replace("\u066C", "").trim().toDoubleOrNull() ?: 0.0

    /**
     * **تاريخ الصلاحية على بند الشرا**: اختياري. البند اللي من غير تاريخ بيتحفظ من غير تاريخ،
     * وما بيدخلش تقرير الصلاحيات ولا بيتأثر بأي شكل — ما بنخترعش تاريخ.
     */
    private fun cairoZone(): java.time.ZoneId = java.time.ZoneId.of("Africa/Cairo")

    /** اليوم المعروض: اللي اختاره المستخدم، وإلا النهاردة في القاهرة. */
    private fun currentDay(): String = invoiceDate ?: java.time.LocalDate.now(cairoZone()).toString()

    private fun dateLabel(): String = "التاريخ: " + currentDay()

    /**
     * **تاريخ المستند كـISO**: منتصف النهار بتوقيت القاهرة في اليوم المختار — فالفاتورة تتحسب في
     * اليوم اللي المستخدم شايفه مهما كان توقيت الجهاز، ومهما كان وقت الحفظ.
     */
    private fun createdAtIso(): String {
        val day = invoiceDate ?: return java.time.Instant.now().toString()
        return try {
            java.time.LocalDate.parse(day).atTime(12, 0).atZone(cairoZone()).toInstant().toString()
        } catch (e: Throwable) {
            java.time.Instant.now().toString()
        }
    }

    /** منتقي تاريخ الفاتورة — نفس منتقي تاريخ الصلاحية. */
    private fun pickInvoiceDate() {
        if (invoiceDateLocked) return
        val start = try {
            java.time.LocalDate.parse(currentDay())
        } catch (e: Throwable) {
            java.time.LocalDate.now(cairoZone())
        }
        val dlg = android.app.DatePickerDialog(
            Tokens.dialogContext(this),
            { _, y, m, d ->
                invoiceDate = java.time.LocalDate.of(y, m + 1, d).toString()
                dateView?.text = dateLabel()
                recalc()
            },
            start.year, start.monthValue - 1, start.dayOfMonth,
        )
        dlg.setTitle("تاريخ الفاتورة")
        dlg.show()
    }

    private fun pickExpiry(r: Row) {
        val zone = java.time.ZoneId.of("Africa/Cairo")
        val start = try {
            java.time.LocalDate.parse(r.expiry)
        } catch (e: Throwable) {
            java.time.LocalDate.now(zone)
        }
        val dlg = android.app.DatePickerDialog(
            Tokens.dialogContext(this),
            { _, y, m, d ->
                r.expiry = java.time.LocalDate.of(y, m + 1, d).toString()
                paintExpiry(r)
                linesDirty = true
                recalc()
            },
            start.year, start.monthValue - 1, start.dayOfMonth,
        )
        dlg.setTitle("تاريخ الصلاحية")
        dlg.show()
    }

    private fun paintExpiry(r: Row) {
        val row = r.expiryRow ?: return
        // على الشراء بس: البيع والمرتجعات مالهمش تاريخ صلاحية على البند.
        row.visibility = if (type == "purchase") View.VISIBLE else View.GONE
        r.expiryChip?.text = if (r.expiry == null) "تاريخ الصلاحية: —" else "تاريخ الصلاحية: " + Tokens.ltr(r.expiry!!)
    }

    /**
     * **علم «المدفوع متسجل»**: فاتورة جديدة إلى من الشاشة (نقدي فاضي = مدفوع بالكامل، وكتابة صفر
     * بإيد المستخدم = مادفعش). **تعديل مستند** إلى يفضل زي ما هو مخزّن إلا لو المستخدم كتب في
     * خانة المدفوع أو غيّر النوع بنفسه (وساعتها بيتحذّر بالفرق قبل الحفظ).
     */
    private fun recordedFlag(): Boolean {
        val screen = !(type == "cash_sale" && paidValue() == 0.0 && !paidTouched)
        if (invoiceId == null) return screen
        val stored = loadedRecorded ?: return screen
        if (paidTouched) return screen
        if (type != loadedType) return screen
        return stored
    }

    private fun draft(): BackupStore.InvoiceDraft {
        val lines = rows.map {
            BackupStore.DraftLine(
                productId = it.productId,
                productName = it.name,
                unit = it.unit,
                qty = num(it.qty),
                price = num(it.price),
                unitFactor = it.factor,
                // **التكلفة بتروح مع البند** (قاعدة مينا: التكلفة بتتثبت وقت البيع).
                unitCost = it.unitCost,
                // التاريخ على الشراء بس — أي نوع تاني بيتحفظ من غير تاريخ.
                expiry = if (type == "purchase") it.expiry else null,
                discountKind = it.discountKind,
                discountValue = it.discountValue,
                promoName = it.promoName,
                promoSaved = it.promoSaved,
            )
        }
        // **نصيب المرتجع من الأصل**: الخصم بنسبة قيمة اللي رجع، والضريبة تراكمي على المرتجعات
        // السابقة. بيتحسب هنا (مش في الخانة) عشان الإجمالي المحفوظ يبقى صح مهما اتغيّرت الكميات.
        val ref = refOrig
        val fromOriginal = ref != null && isReturn(type)
        // **نفس أساس الأصل**: `ref.subtotal` = مجموع صافي البنود بعد خصم السطر، فالنصيب لازم
        // يتحسب على نفس الرقم. قبل كده كان `qty*price` (قبل الخصم) مقابل صافي الأصل، فنصيب
        // الخصم كان بيطلع أكبر من حقه.
        val returnSubtotal = Money.round2(lines.sumOf { it.netTotal })
        val sharedDiscount = if (fromOriginal) {
            ReturnShares.discountShare(ref!!.discount, ref.subtotal, returnSubtotal)
        } else null
        val sharedTax = if (fromOriginal) {
            ReturnShares.taxShare(
                origTax = ref!!.taxAmount,
                origSubtotal = ref.subtotal,
                returnSubtotal = returnSubtotal,
                alreadyReturnedSubtotal = refPrev?.subtotal ?: 0.0,
                alreadyReturnedTax = refPrev?.tax ?: 0.0,
            )
        } else null
        // **سطور إضافات الأصل بنصيبها**: الأسماء بتفضل، والمجموع = نصيب المرتجع بالقرش.
        val sharedExtraLines = if (fromOriginal) {
            ReturnShares.extrasLines(
                lines = originalExtraLines(ref!!),
                origSubtotal = ref.subtotal,
                returnSubtotal = returnSubtotal,
                alreadyReturnedSubtotal = refPrev?.subtotal ?: 0.0,
                alreadyReturnedExtras = refPrev?.extras ?: 0.0,
            )
        } else emptyList()
        val sharedExtras = if (fromOriginal) Money.round2(sharedExtraLines.sumOf { it.second }) else null
        return BackupStore.InvoiceDraft(
            type = type,
            partyId = partyId,
            partyName = partyName.text.toString().trim(),
            createdAt = createdAtIso(),
            lines = lines,
            discount = sharedDiscount ?: num(discount),
            extraCharges = sharedExtras ?: num(extra),
            paid = if (partFields.values.any { num(it) != 0.0 }) partFields.values.sumOf { num(it) } else num(paid),
            // **بيع نقدي مدفوعه صفر ومحدش كتب حاجة = مدفوع بالكامل** (قاعدة الويب للبيانات القديمة).
            // **صفر مكتوب بإيد المستخدم ≠ خانة ما اتلمستش**: النقدي الفاضي مدفوع بالكامل،
            // والنقدي اللي فيه صفر مكتوب يعني «مادفعش» ويفضل دين.
            paymentRecorded = recordedFlag(),
            notes = notes.text.toString().trim().ifEmpty { null },
            footerNote = InvoiceFooterNote.normalize(footerNote.text.toString()).ifEmpty { null },
            overrideTotal = storedTotal?.takeIf { !linesDirty },
            refundCash = if (isReturn(type)) num(refund) else 0.0,
            refInvoiceId = refInvoiceId,
            // أسماء سطور الإضافات بتتحفظ ما دام المبلغ زي ما هو؛ لو اتغيّر، بنسيب الأسماء (المبلغ
            // بقى مش بتاعها) بدل ما الورق يقول سطر برقم غلط.
            extraChargesRaw = if (fromOriginal) extrasRawOf(sharedExtraLines)
            else if (loadedExtra != null && num(extra) != loadedExtra) null else extraRaw,
            // **الضريبة من المستند مش من الإعداد**: التعديل والمرتجع بيكملوا بنسبة المستند الأصلي.
            taxRate = taxRate,
            // **المرتجع من أصل**: ضريبته نصيبها التراكمي من ضريبة الأصل (بالقرش)، مش نسبة الشركة
            // النهاردة ولا نسبة الأصل × بنود المرتجع (اللي بتفرق قرش كل مرة).
            overrideTax = if (fromOriginal) Money.round2(sharedTax ?: 0.0) else storedTax?.takeIf { !linesDirty },
            paidParts = partFields.entries
                .filter { num(it.value) != 0.0 }
                .map { BackupStore.PaidPart(it.key, Money.round2(num(it.value))) },
            repId = repId,
            repName = repName,
            commissionRate = repRate,
            commissionFixed = repFixed,
        )
    }

    /** سطور إضافات الأصل (بدون سطر الضريبة — ليه حسابه لوحده) من نص السطور المحفوظ. */
    private fun originalExtraLines(src: BackupStore.RefInvoice): List<Pair<String, Double>> {
        val raw = src.extraChargesRaw
        if (!raw.isNullOrBlank()) {
            try {
                val arr = org.json.JSONArray(raw)
                val out = ArrayList<Pair<String, Double>>(arr.length())
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val name = o.optString("name", "").trim()
                    val amount = o.optDouble("amount", 0.0)
                    if (name.isEmpty() || amount <= 0.0) continue
                    if (ReturnShares.isTaxLine(name)) continue
                    out.add(name to Money.round2(amount))
                }
                if (out.isNotEmpty()) return out
            } catch (ignored: Throwable) {
                // سطور مش مقروءة: منرجعش نخترع أسماء — بنستخدم الإجمالي تحت.
            }
        }
        // إجمالي الإضافات بلا أسماء (فاتورة قديمة): سطر واحد بالنصيب، والاسم بيقول إنه إضافة.
        if (src.extraCharges > 0.0) return listOf("إضافات" to Money.round2(src.extraCharges))
        return emptyList()
    }

    /** نص سطور الإضافات اللي بيتحفظ على المرتجع — نفس شكل الملف (اسم + مبلغ). */
    private fun extrasRawOf(lines: List<Pair<String, Double>>): String? {
        if (lines.isEmpty()) return null
        val arr = org.json.JSONArray()
        for ((name, amount) in lines) {
            arr.put(org.json.JSONObject().put("name", name).put("amount", Money.round2(amount)))
        }
        return arr.toString()
    }

    private fun recalc() {
        for (r in rows) if (r.costShown) showCost(r)
        val d = draft()
        // **الخانة بتوري النصيب اللي بيتحسب فعلًا**: المرتجع من أصل خصمه مش اللي مكتوب، هو نصيبه
        // من خصم الأصل — فلو الخانة فضلت صفر والرقم بيتحسب، الشاشة بتكدب على اللي بيقراها.
        if (refOrig != null && isReturn(type) && !applyingShare) {
            val want = Paper.amount(d.discount)
            val wantExtra = Paper.amount(d.extraCharges)
            if (discount.text.toString() != want || extra.text.toString() != wantExtra) {
                applyingShare = true
                if (discount.text.toString() != want) discount.setText(want)
                if (extra.text.toString() != wantExtra) extra.setText(wantExtra)
                applyingShare = false
            }
        }
        val commission = d.commission

        // **أرقام الشريط من نفس مصدر الورق**: القطع بنفس قاعدة `Paper.totalQty` (البنود الموجبة
        // بس) وبنفس تنسيق `Paper.qtyText`، والإجمالي بنفس `Paper.money` بتاع الطباعة.
        if (::emptyHint.isInitialized) emptyHint.visibility = if (rows.isEmpty()) View.VISIBLE else View.GONE
        if (::bottomBar.isInitialized) {
            val qty = Money.round2(d.lines.sumOf { if (it.qty > 0) it.qty else 0.0 })
            bottomBar.setQty(Paper.qtyText(qty))
            bottomBar.setTotal(Paper.money(d.total))
        }
        // **سطر التوفير** (ob-95): المبلغ لخصومات العروض بس، وعدد القطع للهدايا — قيمة الهدية
        // مش محفوظة على السطر، وأي سعر نخترعه يبقى رقم من عندنا مش من البيانات.
        val promoSaved = Money.round2(
            d.lines.filter { !it.promoName.isNullOrBlank() }.sumOf { it.promoSaved },
        )
        val promoGifts = Money.round2(
            d.lines.filter { !it.promoName.isNullOrBlank() && it.price == 0.0 && it.qty > 0 }.sumOf { it.qty },
        )
        totalView.text = "الإجمالي: ${Paper.money(d.total)}" +
            (if (promoSaved > 0.005 || promoGifts > 0.0) {
                "  ·  وفّرت في الفاتورة دي " +
                    (if (promoSaved > 0.005) Paper.money(promoSaved) + " من عروض الكميات" else "") +
                    (if (promoGifts > 0.0) (if (promoSaved > 0.005) " و" else "") + Paper.qtyText(promoGifts) + " هدية" else "")
            } else "") +
            // **سطر الضريبة في شاشة الإدخال**: بيتقال قبل الحفظ، وما يظهرش خالص لو النسبة صفر.
            (if (d.tax != 0.0) "  ·  ضريبة القيمة المضافة ${Paper.money(d.tax)} (" + taxRateText(d.taxRate) + "٪)" else "") +
            "  ·  البنود: ${d.lines.size}" +
            (if (commission != 0.0) "  ·  عمولة المندوب: " + Paper.money(commission) else "")
        // **تحذيرات الفاتورة وانت لسه بتكتب** (قاعدة مينا: التحذير قبل الحفظ، مش بعده).
        val guardLines = rows.map {
            InvoiceGuards.Line(
                name = it.name,
                productId = it.productId,
                qty = num(it.qty),
                factor = it.factor,
                price = num(it.price),
                unitCost = it.unitCost,
                unit = it.unit,
                isGift = it.isGift,
            )
        }
        // **حد الائتمان**: التحذير بيبان وانت لسه بتكتب، والمنع للمندوب بس (قرار مينا ١ يناير ٢٠٢٧).
        // المبلغ اللي بيزوّد الدين = إجمالي الفاتورة - المدفوع. الكاش مش بيزوّد دين.
        val pid = partyId
        val credit = if (pid != null && !isReturn(type)) {
            val debt = Money.round2(Math.max(d.total - d.paidTotal, 0.0))
            InvoiceGuards.creditCheck(
                currentBalance = db.partyBalanceOf(pid),
                limit = db.partyCreditLimit(pid),
                amount = if (type == "cash_sale") 0.0 else debt,
                isRep = StoreInfo.roleOf(this) == Role.REP,
            )
        } else null
        lastCreditBlock = credit?.block == true
        val creditText = if (credit != null) InvoiceGuards.creditText(partyName.text.toString().trim(), credit) else ""
        lastGuardText = listOf(
            InvoiceGuards.text(
                InvoiceGuards.belowCost(guardLines, type),
                if (isReturn(type) || type == "purchase") emptyList()
                else InvoiceGuards.overAvailable(guardLines, availableQty),
            ),
            creditText,
        ).filter { it.isNotEmpty() }.joinToString(" · ")
        warnView?.let { view ->
            view.text = lastGuardText
            view.visibility = if (lastGuardText.isEmpty()) View.GONE else View.VISIBLE
        }
        val stored = storedTotal
        val diff = if (stored != null) Money.round2(stored - d.computedTotal) else 0.0
        if (stored != null && Math.abs(diff) > 0.004) {
            diffView.visibility = View.VISIBLE
            diffView.text = if (!linesDirty) {
                "إجمالي الفاتورة المحفوظ ${Paper.money(stored)} · مجموع البنود + الضريبة ${Paper.money(d.computedTotal)} · الفرق ${Paper.money(diff)}" +
                    "\nهيتحفظ الإجمالي المحفوظ زي ما هو طالما البنود ما اتغيّرتش."
            } else {
                "مجموع البنود + الضريبة بقى ${Paper.money(d.computedTotal)} · الفرق اللي كان ${Paper.money(diff)} هيتشال — الإجمالي هيتحفظ ${Paper.money(d.computedTotal)}"
            }
        } else {
            diffView.visibility = View.GONE
        }
        persistDraft()
    }


    /**
     * **استعلام السطر**: بيع ← «التكلفة: X · المكسب: Y» (المكسب = (السعر - الخصم - التكلفة) × الكمية)،
     * شراء ← «آخر سعر من المورد ده». بيظهر بس بعد دوسة «استعلام»، وبيتحدّث لو السعر اتغيّر بعدها.
     * التكلفة من السطر نفسه (جاية مع قايمة الأصناف)، مش استعلام جديد لكل سطر.
     */
    private fun showCost(r: Row) {
        val view = r.hint ?: return
        if (!r.costShown) {
            view.visibility = View.GONE
            return
        }
        view.visibility = View.VISIBLE
        if (!saleSide()) {
            val note = r.costNote
            view.text = note ?: "مفيش سعر شراء سابق من المورد ده"
            view.setTextColor(Tokens.textFaint)
            return
        }
        val cost = r.unitCost
        if (cost == null || cost <= 0.0) {
            view.text = "مفيش تكلفة مسجّلة"
            view.setTextColor(Tokens.textFaint)
            return
        }
        val qty = num(r.qty)
        val price = num(r.price)
        val gross = qty * price
        val disc = when (r.discountKind) {
            "percent" -> gross * r.discountValue / 100.0
            "amount" -> r.discountValue
            else -> 0.0
        }
        val profit = Money.round2(gross - disc - qty * cost)
        val under = price > 0.0 && price + 0.0001 < cost
        view.text = "التكلفة: " + Paper.money(cost) + " · المكسب: " + Paper.money(profit) +
            (if (under) " · أقل من التكلفة" else "")
        view.setTextColor(if (under) Tokens.negative else Tokens.textFaint)
    }

    /** **حقل جوّه الكارت**: بلاطة فاتحة بحواف مدوّرة بدل الخط الافتراضي اللي تحت. */
    private fun field(e: EditText): EditText = e.apply {
        val d = resources.displayMetrics.density
        background = android.graphics.drawable.GradientDrawable().apply {
            shape = android.graphics.drawable.GradientDrawable.RECTANGLE
            cornerRadius = 10f * d
            setColor(Tokens.surfaceAlt)
            setStroke((1 * d).toInt(), Tokens.border)
        }
        setPadding((4 * d).toInt(), (4 * d).toInt(), (4 * d).toInt(), (4 * d).toInt())
        setTextColor(Tokens.textPrimary)
        minHeight = 0
        minimumHeight = 0
    }

    private fun addRow(
        productId: String?,
        name: String,
        unit: String?,
        price: Double,
        factor: Double = 1.0,
        unitCost: Double? = null,
        costNote: String? = null,
        onHand: Double? = null,
        expiry: String? = null,
        manual: Boolean = false,
        code: String? = null,
        discountKind: String? = null,
        discountValue: Double = 0.0,
        /** **الكمية اللي السطر يبدأ بيها** — الافتراضي ١ (الإضافة اليدوية)، والاستيراد بيحط كمية الملف. */
        qty: Double = 1.0,
    ) {
        // **السطر كارت** زي القوايم، والاسم بحبر أساسي مقروء في الشمس.
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_VERTICAL
        }
        // السطر بيتملى بعد ما الحقول تتولد؛ الحقول محتاجاه عشان تعرف تعلّم «السعر اتكتب يدوي».
        var holder: Row? = null
        val nameView = TextView(this).apply {
            // **كود الصنف جنب الاسم** في السطر — من غير ما يبقى عمود جديد يزنّ الشاشة.
            text = if (code.isNullOrBlank()) name else "$name · " + Tokens.ltr(code)
            textSize = 13f
            setTextColor(Tokens.textPrimary)
            maxLines = 2
        }
        // **استعلام السعر من سطر الفاتورة**: دوس على اسم الصنف تشوف كل مرة اشتريته فيها.
        if (productId != null) {
            nameView.setOnClickListener { PriceQuery.show(this@NewInvoiceActivity, db, productId, name) }
        }
        // **الاسم وتحته «المتاح»**: نفس الرقم اللي في قايمة الاختيار، بالوحدة الصغرى.
        val nameCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        nameCol.addView(nameView)
        if (productId != null && onHand != null) {
            val avail = availableLine(onHand, unit, productId)
            availViews[productId] = avail
            nameCol.addView(avail)
        }
        row.addView(nameCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.6f))
        val qty = Tokens.field(this).apply {
            id = View.generateViewId()
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText(Paper.qtyText(qty))
            hint = "كمية"
            textSize = 13f
            gravity = android.view.Gravity.CENTER
            addTextChangedListener(object : android.text.TextWatcher {
                override fun afterTextChanged(s: android.text.Editable?) = recalc()
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                // **الكمية اتغيّرت يبقى السعر يتبع شريحة الكمية** (إلا لو المستخدم كتب السعر بنفسه).
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {
                    holder?.let {
                        applyTierPrice(it, restoreWhenNone = true)
                        applyOffer(it)
                    }
                }
            })
        }
        field(qty)
        val qtyBox = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL }
        qtyBox.addView(qty, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(qtyBox, LinearLayout.LayoutParams(dp(70), ViewGroup.LayoutParams.WRAP_CONTENT))
        val priceView = Tokens.field(this).apply {
            id = View.generateViewId()
            // **`price_edit`**: اللي مش مسموح له بتعديل سعر البيع ياخد سعر القايمة وما يغيّرش فيه.
            if (!StoreInfo.can(this@NewInvoiceActivity, "price_edit")) {
                isEnabled = false
                setTextColor(Tokens.textMuted)
            }
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            // **صيغة واحدة للأرقام في البرنامج**: 6,240.00 مش 6240.0.
            setText(if (price == 0.0) "" else Paper.amount(price))
            hint = "سعر"
            textSize = 13f
            gravity = android.view.Gravity.CENTER
            addTextChangedListener(simpleWatcher())
        }
        field(priceView)
        priceView.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(s: android.text.Editable?) {}
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {
                // **التعديل اليدوي بيلغي التلقائي للسطر ده بس.**
                if (holder?.applying != true) {
                    holder?.priceManual = true
                    holder?.let { applyOffer(it) }
                }
            }
        })
        val priceBox = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; layoutDirection = View.LAYOUT_DIRECTION_RTL }
        priceBox.addView(priceView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(priceBox, LinearLayout.LayoutParams(dp(88), ViewGroup.LayoutParams.WRAP_CONTENT))
        // زر الوحدة دايمًا موجود في عموده: «كيس/كرتونة» لو الصنف له وحدة كبيرة، وإلا وحدة القطعة.
        val unitLabel = Tokens.chip(this, unit ?: "قطعة")
        val del = Tokens.action(this, "×").apply {
            textSize = 11f
            minHeight = 0
            minimumHeight = 0
            setPadding(0, dp(4), 0, dp(4))
        }
        row.addView(del, LinearLayout.LayoutParams(dp(48), ViewGroup.LayoutParams.WRAP_CONTENT))

        // **مستويات الوحدة** (حبة ← باكت ← شدة ← كرتونة): السطر بيختار أي مستوى، والمعامل
        // اللي بيوصل للوحدة الصغرى هو اللي بيتخزّن على البند — فالمخزون والإجمالي يتحسبوا صح.
        val levels = productId?.let { db.units(it) } ?: emptyList()
        val unitBtn: TextView? = if (levels.size > 1) Tokens.chip(this, unit ?: levels.first().name, tappable = true).apply {
            setOnClickListener {
                val r = holder ?: return@setOnClickListener
                pickUnit(r)
                // **وتكلفة السطر بتتبع الوحدة** بنفس المعامل: ما ينفعش السعر يبقى للكرتونة
                // والتكلفة تفضل للقطعة — الربح هيطلع غلط.
                r.costPerPiece?.let { per ->
                    r.unitCost = Money.round2(per * r.factor)
                    r.hint?.text = "التكلفة المسجّلة: ${Paper.money(r.unitCost!!)}"
                }
                text = r.unit ?: levels.first().name
                linesDirty = true
                recalc()
            }
        } else null
        if (unitBtn != null) {
            row.addView(unitBtn, LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.WRAP_CONTENT))
        } else {
            row.addView(unitLabel, LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.WRAP_CONTENT))
        }

        // **خصم السطر**: زر صغير على السطر بيفتح نسبة/مبلغ. الشكل: «خصم» أو «خصم ١٠٪» أو «خصم ٥٠».
        val discBtn = Tokens.chip(this, "خصم", tappable = true).apply { setOnClickListener { holder?.let { pickLineDiscount(it) } } }
        row.addView(discBtn, LinearLayout.LayoutParams(dp(56), ViewGroup.LayoutParams.WRAP_CONTENT))
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(4), dp(2), dp(4), dp(2))
            addView(row)
        }
        // **صف تاريخ الصلاحية** جوّه كارت البند: بيظهر على الشراء بس (بيتخفي في `paintExpiry`).
        val expiryChip = Tokens.chip(this, "تاريخ الصلاحية: —", tappable = true)
        val clearExpiry = Tokens.action(this, "×").apply {
            textSize = 11f
            minHeight = 0
            minimumHeight = 0
            setPadding(0, dp(2), 0, dp(2))
            contentDescription = "مسح تاريخ الصلاحية"
        }
        val expiryRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(expiryChip, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            addView(clearExpiry, LinearLayout.LayoutParams(dp(40), ViewGroup.LayoutParams.WRAP_CONTENT))
            visibility = View.GONE
        }
        card.addView(expiryRow)
        // **استعلام السطر**: دوسة تظهر التكلفة والمكسب (بيع) أو آخر سعر من المورد (شراء)،
        // ودوسة تانية تخفيها وترجّع السطر نضيف.
        val costBtn = Tokens.chip(this, "استعلام", tappable = true).apply {
            // **`purchase_cost`**: التكلفة والمكسب على السطر بيتقفلوا مع المفتاح.
            if (!StoreInfo.can(this@NewInvoiceActivity, "purchase_cost")) visibility = View.GONE
            setOnClickListener {
                val r = holder ?: return@setOnClickListener
                r.costShown = !r.costShown
                if (r.costShown) showCost(r) else r.hint?.visibility = View.GONE
                text = if (r.costShown) "إخفاء" else "استعلام"
            }
        }
        card.addView(costBtn)
        Tokens.cardify(card)
        // **التكلفة اللي هتتحفظ مع البند ظاهرة على السطر** — أو مصدر سعر الشراء (مورد وتاريخ).
        // من غيرها المستخدم ما يعرفش إن الربح هيطلع غلط، وما بيلاقيش من فين جت التكلفة.
        // **التكلفة والمكسب على السطر** (بيع): التكلفة من كارت الصنف، والمكسب بيتحدّث مع الكمية
        // والسعر والخصم. المشتريات بتفضل بتوري مصدر سعر الشراء (مورد وتاريخ).
        val hint = costNote ?: unitCost?.takeIf { it > 0 }?.let { "التكلفة: ${Paper.money(it)}" }
            ?: if (saleSide()) "مفيش تكلفة مسجّلة" else null
        val hintView: TextView? = if (hint != null) {
            TextView(this).apply {
                text = hint
                textSize = 11f
                setTextColor(Tokens.textFaint)
                setPadding(dp(4), 0, dp(4), dp(2))
                // **مخفي لحد الدوس على «استعلام»** — مفيش تكلفة ولا ألوان على السطر من غير طلب.
                visibility = View.GONE
            }.also { card.addView(it) }
        } else null
        // **سطر التشجيع** (ob-95): بيتولد مخفي، وبيظهر لما الكمية تبقى أقل من أول عرض.
        val promoHintView = TextView(this).apply {
            textSize = 11f
            setTextColor(Tokens.accentDark)
            setPadding(dp(4), 0, dp(4), dp(2))
            visibility = View.GONE
        }
        card.addView(promoHintView)
        linesBox.addView(card)
        // **تكلفة القطعة** هي اللي بتتحفظ في الحساب، وتكلفة السطر = تكلفة القطعة × معامل وحدته.
        val f0 = if (factor > 1.0) factor else 1.0
        val perPiece = unitCost?.takeIf { it > 0 }?.let { Money.round2(it / f0) }
        val r = Row(
            productId, name, unit, factor, qty, priceView, unitBtn, levels,
            unitCost, perPiece, hintView, expiry, expiryChip, expiryRow,
            priceManual = manual,
        )
        r.discBtn = discBtn
        r.card = card
        r.nameView = nameView
        r.costNote = costNote
        r.promoHint = promoHintView
        // **خصم الأصل بينزل على سطر المرتجع** — والمرتجع ما بيرجّعش أكتر من المدفوع.
        if (discountKind != null && discountValue > 0.0) {
            r.discountKind = discountKind
            r.discountValue = discountValue
            r.discountManual = true
            paintDiscount(r)
        }
        unitBtn?.text = unit ?: levels.firstOrNull()?.name ?: "وحدة"
        holder = r
        rows.add(r)
        paintExpiry(r)
        del.setOnClickListener {
            removeGift(r)
            linesBox.removeView(card)
            rows.removeAll { it.qty === qty }
            linesDirty = true
            recalc()
        }
        linesDirty = true
        // **أول ما السطر يتولد**: لو الصنف له شريحة مطبقة على الكمية دي، سعرها هو سعر السطر.
        // الصنف اللي بلا شرائح ما بنلمسش سعره — يفضل زي دلوقتي بالحرف.
        applyTierPrice(r, restoreWhenNone = false)
        applyOffer(r)
        recalc()
    }

    /**
     * **سطر التشجيع تحت السطر** (ob-95): «ضيف ٣ قطع واستفد بخصم ٥٪» لما الكمية أقل من أول عرض.
     * **أقرب عرض واحد بس** — مش كل العروض، عشان السطر ما يبقاش قايمة.
     */
    private fun showOfferHint(r: Row, productId: String, qty: Double) {
        val view = r.promoHint ?: return
        // **الحساب في الـcore** (`QtyOffers.hint`) عشان يتست لوحده، والشاشة بتنفّذ بس.
        val text = try {
            QtyOffers.hint(
                db.qtyOffers(productId).map { QtyOffers.Offer(it.minQty, it.kind, it.value) },
                baseQty = qty * (if (r.factor > 1.0) r.factor else 1.0),
                factor = r.factor,
            )
        } catch (e: Throwable) {
            null
        }
        if (text == null) {
            view.visibility = View.GONE
            return
        }
        view.text = text
        view.visibility = View.VISIBLE
    }

    /** نص زر الخصم على السطر: «خصم» أو «خصم ١٠٪» أو «خصم ٥٠». */
    private fun discountLabel(r: Row): String {
        // **اسم العرض جنب السطر** (ob-95): `promo_name` كان بيتحفظ في القاعدة ومش بيتعرض في أي
        // مكان — العميل بياخد سطر بسعر صفر من غير كلمة «هدية» ولا سبب الخصم.
        val promo = r.promoName?.takeIf { it.isNotBlank() }?.let { " · " + it } ?: ""
        if (r.isGift) return "هدية$promo"
        val v = r.discountValue
        if (v <= 0.0) return "خصم$promo"
        return (if (r.discountKind == "percent") "خصم " + Paper.qtyText(v) + "٪" else "خصم " + Paper.amount(v)) + promo
    }

    private fun paintDiscount(r: Row) {
        r.discBtn?.text = discountLabel(r)
    }

    /**
     * **خصم السطر**: نسبة أو مبلغ. الخصم بيتحفظ على البند ومتجمد وقت الحفظ، وتغيير أي حاجة بعده
     * ما بيغيّرش فاتورة قديمة. صفر = بدون خصم.
     */
    private fun pickLineDiscount(r: Row) {
        var kind = r.discountKind ?: "percent"
        val value = Tokens.field(this).apply {
            hint = "القيمة"
            textSize = 15f
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText(if (r.discountValue > 0.0) Tokens.editNumber(r.discountValue) else "")
        }
        val kindBtn = TextView(this)
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(8), dp(8), dp(8), dp(8))
            addView(TextView(this@NewInvoiceActivity).apply {
                text = "خصم السطر — نسبة من السطر أو مبلغ بالفلوس"
                textSize = 12f
                setTextColor(Tokens.textMuted)
            })
        }
        fun paintKind() {
            kindBtn.text = if (kind == "percent") "نسبة ٪" else "مبلغ"
        }
        kindBtn.apply {
            textSize = 14f
            setPadding(0, dp(8), 0, dp(8))
            setTextColor(Tokens.textPrimary)
            setOnClickListener { kind = if (kind == "percent") "amount" else "percent"; paintKind() }
        }
        paintKind()
        box.addView(kindBtn)
        box.addView(value)
        val dialog = Tokens.dialog(this).setTitle("خصم السطر").setView(box)
            .setPositiveButton("تمام", null)
            .setNeutralButton("بدون خصم", null)
            .setNegativeButton("إلغاء", null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val v = Tokens.parseNumber(value.text) ?: 0.0
                r.discountKind = if (v > 0.0) kind else null
                r.discountValue = if (v > 0.0) v else 0.0
                // **التعديل اليدوي بيلغي التلقائي للسطر ده بس.**
                r.discountManual = true
                r.promoName = null
                removeGift(r)
                paintDiscount(r)
                linesDirty = true
                recalc()
                dialog.dismiss()
            }
            dialog.getButton(android.app.AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
                r.discountKind = null
                r.discountValue = 0.0
                r.discountManual = true
                r.promoName = null
                removeGift(r)
                paintDiscount(r)
                linesDirty = true
                recalc()
                dialog.dismiss()
            }
        }
        dialog.show()
    }

    /** البيع بس اللي بياخد عروض الكميات (نقدي وآجل) — المشتريات والمرتجعات زي ما هي. */
    private fun saleSide(): Boolean = type == "cash_sale" || type == "credit_sale"

    /** كتابة السعر برمجيًا: مش تعديل يدوي، فما بيلغيش التحديث التلقائي. */
    private fun setPrice(r: Row, value: Double) {
        r.applying = true
        r.price.setText(if (value == 0.0) "" else Paper.amount(value))
        r.applying = false
    }

    /**
     * **عرض الكمية على السطر**: شريحة السعر بتحدد السعر الأول، وبعدها العرض (خصم أو هدية).
     * لو أكتر من عرض طابق، الأقوى واحد بس. الهدية بتتضاف كسطر بسعر صفر بنفس الصنف،
     * وبتتحسب في المخزون زي أي بيع، ومش بتدخل في الإجمالي.
     */
    private fun applyOffer(r: Row) {
        if (!saleSide() || r.isGift) return
        val pid = r.productId ?: return
        val qty = Tokens.parseNumber(r.qty.text) ?: 0.0
        val price = Tokens.parseNumber(r.price.text) ?: 0.0
        val applied = db.offerFor(pid, qty, r.factor, price)
        if (applied == null) {
            // **سطر التشجيع** (ob-95): الكمية أقل من أول عرض — نقول أقرب عرض بس، مش كلهم.
            showOfferHint(r, pid, qty)
            r.promoSaved = 0.0
            if (!r.discountManual) {
                r.discountKind = null
                r.discountValue = 0.0
                r.promoName = null
                paintDiscount(r)
            }
            removeGift(r)
            return
        }
        r.promoHint?.visibility = View.GONE
        if (!r.discountManual) {
            // **رقم العرض** مش رقم الخصم: نسبة على الإجمالي أو مبلغ، والهدية مش فلوس.
            val gross = Money.round2(qty * price)
            r.promoSaved = when (applied.discountKind) {
                "percent" -> Money.round2(gross * (if (applied.discountValue > 100.0) 100.0 else applied.discountValue) / 100.0)
                "amount" -> Money.round2(if (applied.discountValue > gross) gross else applied.discountValue)
                else -> 0.0
            }
            r.discountKind = applied.discountKind
            r.discountValue = applied.discountValue
            r.promoName = applied.label
            paintDiscount(r)
        }
        if (applied.bonusUnits > 0.0) ensureGift(r, applied.bonusUnits, applied.label) else removeGift(r)
    }

    /** سطر الهدية: نفس الصنف بسعر صفر وبالكمية اللي العرض بيدّيها، وبيتحدّث مع كمية السطر. */
    private fun ensureGift(source: Row, units: Double, label: String) {
        val existing = source.giftRow
        if (existing != null) {
            existing.qty.setText(if (units == Math.floor(units)) units.toLong().toString() else units.toString())
            existing.promoName = label
            paintDiscount(existing)
            return
        }
        val pid = source.productId ?: return
        addRow(pid, source.name + " (هدية)", source.unit, 0.0, source.factor, manual = true)
        val gift = rows.lastOrNull() ?: return
        gift.isGift = true
        gift.promoName = label
        gift.qty.setText(if (units == Math.floor(units)) units.toLong().toString() else units.toString())
        paintDiscount(gift)
        source.giftRow = gift
    }

    private fun removeGift(source: Row) {
        val gift = source.giftRow ?: return
        gift.card?.let { linesBox.removeView(it) }
        rows.removeAll { it === gift }
        source.giftRow = null
        linesDirty = true
    }

    /**
     * **سعر السطر من شريحة الكمية**: أعلى شريحة «من كمية» ≤ الكمية × معامل الوحدة.
     * `restoreWhenNone`: لما الكمية تنزل تحت أول شريحة، السطر يرجع لسعره العادي (بدل ما يفضل
     * على سعر شريحة ما بقاش يستحقها).
     */
    private fun applyTierPrice(r: Row, restoreWhenNone: Boolean) {
        if (r.priceManual) return
        if (!saleSide()) return
        val pid = r.productId ?: return
        val qty = Tokens.parseNumber(r.qty.text) ?: 0.0
        val tier = db.tierLinePrice(pid, qty, r.factor)
        if (tier != null) setPrice(r, tier)
        else if (restoreWhenNone) db.lineStartPrice(partyId, pid, r.factor)?.let { setPrice(r, it) }
    }

    /**
     * **اختيار مستوى الوحدة على السطر**: حبة/باكت/شدة/كرتونة. القايمة بتقول كل مستوى
     * بيساوي كام وحدة صغرى وبكام، والسعر اللي هيبدأ بيه السطر (نفس ترتيب `lineStartPrice`).
     */
    private fun pickUnit(r: Row) {
        if (r.levels.isEmpty()) return
        val smallest = r.levels.first().name
        val labels = r.levels.map { l ->
            val factorText = if (l.level == 1) "" else " · " + Paper.qtyText(l.factor) + " " + smallest
            val price = r.productId?.let { db.lineStartPrice(partyId, it, l.factor) }
            val priceText = price?.let { " — " + Paper.money(it) } ?: ""
            l.name + factorText + priceText
        }.toTypedArray()
        Tokens.dialog(this)
            .setTitle("الوحدة")
            .setItems(labels) { _, which ->
                val l = r.levels.getOrNull(which) ?: return@setItems
                r.unit = l.name
                r.factor = l.factor
                r.unitBtn?.text = l.name
                // **نفس المعادلة في الاتجاهين**: قايمة العميل × المعامل ← سعر المستوى ← سعر الصغرى × المعامل.
                r.productId?.let { pid ->
                    db.lineStartPrice(partyId, pid, l.factor)?.let { p -> setPrice(r, p) }
                }
                // الوحدة اتغيّرت يبقى السعر يتحدد من الشريحة الجديدة (المعامل بقى مختلف).
                r.priceManual = false
                applyTierPrice(r, restoreWhenNone = false)
                linesDirty = true
                recalc()
            }
            .show()
    }

    private fun simpleWatcher() = object : android.text.TextWatcher {
        override fun afterTextChanged(s: android.text.Editable?) = recalc()
        override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
    }

    /** اختيار طرف: بحث بالاسم، والقايمة بتتحدث مع الكتابة. */
    private fun pickParty() {
        if (!dbReadyForPicker()) return
        val kind = if (type == "purchase" || type == "purchase_return") "supplier" else "customer"
        val input = Tokens.field(this).apply { hint = "ابحث بالاسم"; setText(partyName.text) }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        fun render(rows: List<BackupStore.PartyRow>) {
            list.removeAllViews()
            for (p in rows) {
                list.addView(Tokens.action(this, "").apply {
                    text = "${p.name} — ${Paper.money(p.balance)}"
                    textSize = 13f
                    setOnClickListener {
                        partyId = p.id
                        partyName.setText(p.name)
                        (scroll.parent as? android.app.Dialog)?.dismiss()
                    }
                })
            }
            if (rows.isEmpty()) list.addView(Tokens.captionView(this, "مفيش طرف بالاسم ده"))
        }
        // **القراءة على خيط خلفي + مؤشر انتظار** (ob-108): نفس عيب منتقي الأصناف.
        // **حارس جيل** (ob-111c): كل حرف بيفتح خيط، ونتيجة قديمة كانت بترسم فوق الأحدث.
        var gen = 0
        fun fill(q: String?) {
            list.removeAllViews()
            list.addView(Tokens.captionView(this, "بيدور…"))
            val wanted = q
            val mine = ++gen
            Thread {
                val rows = try {
                    db.partiesPage(0, 20, kind, wanted)
                } catch (e: Throwable) {
                    emptyList<BackupStore.PartyRow>()
                }
                runOnUiThread { if (mine == gen && !isFinishing) render(rows) }
            }.start()
        }
        input.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(s: android.text.Editable?) = fill(s?.toString())
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(input)
            addView(scroll)
        }
        fill(input.text.toString())
        Tokens.dialog(this)
            .setTitle("اختر الطرف")
            .setView(box)
            // **طرف جديد من جوّه الفاتورة**: الاسم اللي مكتوب في البحث بيتعمل عميل/مورد ويتحدد
            // على الفاتورة على طول — بدل ما يقفل الشاشة ويضيفه من الحسابات.
            .setNeutralButton("طرف جديد") { _, _ -> addPartyFromSearch(kind, input.text.toString()) }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    /** بيعمل الطرف من الاسم المكتوب ويحدده على الفاتورة. */
    private fun addPartyFromSearch(kind: String, raw: String) {
        val name = raw.trim()
        if (name.isEmpty()) {
            Tokens.dialog(this).setMessage("اكتب اسم الطرف الأول").setPositiveButton("تمام", null).show()
            return
        }
        try {
            val id = db.saveParty(BackupStore.PartyDraft(kind = kind, name = name))
            partyId = id
            partyName.setText(name)
            recalc()
        } catch (e: Throwable) {
            Tokens.dialog(this)
                .setMessage("ماحفظتش الطرف: " + (e.message ?: e.javaClass.simpleName))
                .setPositiveButton("تمام", null)
                .show()
        }
    }

    /** يفضّي سطور الشاشة — لما المرتجع بياخد بنود الفاتورة الأصلية. */
    private fun clearRows() {
        linesBox.removeAllViews()
        // **الحالة الفاضية بترجع** بعد أي تفريغ للسطور.
        if (::emptyHint.isInitialized) linesBox.addView(emptyHint)
        rows.clear()
        linesDirty = true
    }

        /**
     * اختيار صنف: بحث، ودوس عليه يتحط في الفاتورة بسعره.
     * **أيقونة الكاميرا جوّه خانة البحث**: اللي بيتقرا بيتحط في الخانة على طول ويفلتر النتائج،
     * ولو مفيش صنف بالباركود الخانة بتفضل بالنص ورسالة بتقول كده.
     * `prefill` = نص ابتدائي (مثلاً باركود اتمسح قبل كده).
     */
    private fun pickProduct(prefill: String? = null) {
        if (!dbReadyForPicker()) return
        lateinit var search: Tokens.SearchBox
        search = Tokens.searchWithScan(this, "ابحث باسم الصنف أو الكود أو الباركود") {
            scanBarcodeInto { code ->
                search.field.setText(code)
                if (db.byBarcode(code) == null) {
                    Tokens.dialog(this)
                        .setTitle("مفيش صنف بالباركود ده")
                        .setMessage(
                            "مسحت ${Tokens.ltr(code)} ومفيش صنف مسجّل عليه الباركود ده.\n" +
                                "الخانة فضلت بالنص — تقدر تدور عليه بالاسم أو تمسح تاني.",
                        )
                        .setPositiveButton("تمام", null)
                        .show()
                }
            }
        }
        val input = search.field
        if (!prefill.isNullOrBlank()) input.setText(prefill)
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        fun render(items: List<BackupStore.ItemRow>) {
            list.removeAllViews()
            for (p in items) {
                // **«المتاح» تحت اسم الصنف**: الرقم مع الصف في نفس الاستعلام (مش استعلام لكل صنف)،
                // وبالوحدة الصغرى. الصفر بلون هادي مش أحمر.
                val card = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                }
                card.addView(Tokens.action(this, "").apply {
                    text = (if (p.code.isNullOrBlank()) "" else "[" + p.code + "] ") + p.name
                    textSize = 13f
                    setOnClickListener {
                        val isSale = type == "cash_sale" || type == "credit_sale"
                        if (isSale) {
                            // **سعر البند على البيع**: قايمة العميل ← آخر سعر اتباع له ← سعر الصنف.
                            val price = db.suggestedPrice(partyId, p.id) ?: db.salePrice(p.id)
                            // **وتكلفته تتثبت مع البند** من كارت الصنف أو من آخر سعر شراء،
                            // والصنف اللي لسه من غير تكلفة بيتقال صريح بدل ربح ١٠٠٪ وهمي.
                            val cost = db.lineUnitCost(type, p.id, 1.0, price, null)
                            addRow(
                                p.id, p.name, p.unit, price,
                                unitCost = cost,
                                costNote = if (cost > 0) {
                                    "التكلفة المسجّلة: ${Paper.money(cost)}"
                                } else {
                                    "من غير تكلفة — اكتب تكلفة الصنف في كارت الصنف أو سجّل شراءه"
                                },
                                onHand = p.onHand,
                                code = p.code,
                            )
                        } else {
                            // **على الشراء**: آخر سعر شراء من نفس المورد ← آخر سعر شراء من أي مورد
                            // ← كارت الصنف ← فاضي (واللي يكتب السعر). والسطر بيقول السعر جاي من مين وإمتى.
                            val start = db.purchaseStartPrice(p.id, partyId)
                            val note = when (start.source) {
                                "same_supplier" -> "آخر شراء من ${start.supplier ?: "المورد"} · ${Paper.money(start.price)}" +
                                    (start.date?.let { " · " + dateText(it) } ?: "")
                                "any_supplier" -> "مفيش شراء من المورد ده — آخر شراء من ${start.supplier ?: "مورد تاني"} · ${Paper.money(start.price)}" +
                                    (start.date?.let { " · " + dateText(it) } ?: "")
                                "card" -> "مفيش شراء سابق للصنف — السعر من كارت الصنف"
                                else -> "مفيش شراء سابق ولا تكلفة على الكارت — اكتب سعر الشراء"
                            }
                            addRow(p.id, p.name, p.unit, start.price, costNote = note, onHand = p.onHand, code = p.code)
                        }
                        (scroll.parent as? android.app.Dialog)?.dismiss()
                    }
                })
                card.addView(availableLine(p.onHand, p.unit, p.id, unitLevels[p.id]))
                list.addView(card)
            }
            if (items.isEmpty()) list.addView(Tokens.captionView(this, "مفيش صنف بالاسم ده"))
        }
        /**
         * **القراءة على خيط خلفي + مؤشر انتظار** (ob-108): كان `itemsPage` و`db.units` بيتقروا على
         * خيط الواجهة، فمنتقي الأصناف يقف من غير أي كلام مع كتالوج كبير.
         */
        // **حارس جيل** (ob-111c): نفس عيب منتقي الأطراف — نتيجة قديمة بترسم فوق الأحدث.
        var gen = 0
        fun fill(q: String?) {
            list.removeAllViews()
            list.addView(Tokens.captionView(this, "بيدور…"))
            val wanted = q
            val mine = ++gen
            Thread {
                val items = try {
                    db.itemsPage(0, 15, wanted)
                } catch (e: Throwable) {
                    emptyList<BackupStore.ItemRow>()
                }
                // **مستويات الوحدة مرة واحدة مع القايمة** — مش خيط لكل سطر.
                for (p in items) {
                    if (!unitLevels.containsKey(p.id)) {
                        unitLevels[p.id] = try { db.units(p.id) } catch (e: Throwable) { emptyList() }
                    }
                }
                runOnUiThread { if (mine == gen && !isFinishing) render(items) }
            }.start()
        }
        input.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(s: android.text.Editable?) = fill(s?.toString())
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(search.view)
            addView(scroll)
        }
        fill(input.text.toString())
        Tokens.dialog(this).setTitle("أضف صنف").setView(box).setNegativeButton("إلغاء", null).show()
    }

    /**
     * **اختيار المندوب**: من قايمة المناديب، أو إضافة مندوب جديد من هنا لو مش موجود.
     * ميزة مدفوعة: اللي مش مفعّل بتطلعله رسالة تفعيل بدل ما القايمة تفتح.
     */
    private fun pickRep() {
        // **القاعدة الأول** (٢ يناير ٢٠٢٧): الزرار بيترسم في `buildUi` قبل `openDb`، ودوسة
        // في أول ٣٣٥ مللي–٥٫٣ ثانية كانت بتضرب `UninitializedPropertyAccessException` من
        // `db.reps()` جوه `fill` — التطبيق بيقفل. نفس حارس `pickParty`/`pickProduct`.
        if (!dbReadyForPicker()) return
        // **البوابة الكاملة** (١ يناير ٢٠٢٧): فحص «النسخة أصلية» الأول زي أي ميزة مدفوعة،
        // مش `isPaid` لوحدها.
        if (!RepGate.allowed(this)) return
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(box) }
        fun fill() {
            box.removeAllViews()
            box.addView(Tokens.action(this, "").apply {
                text = "بدون مندوب"
                setOnClickListener {
                    repId = null; repName = null; repRate = 0.0; repFixed = 0.0
                    paintRep()
                    (scroll.parent as? android.app.Dialog)?.dismiss()
                }
            })
            for (r in db.reps()) {
                val basis = buildString {
                    if (r.rate > 0) append("نسبة ").append(Tokens.editNumber(r.rate)).append("٪")
                    if (r.fixed > 0) { if (isNotEmpty()) append(" + "); append("ثابت ").append(Tokens.money(r.fixed)) }
                    if (isEmpty()) append("من غير عمولة")
                }
                box.addView(Tokens.action(this, "").apply {
                    text = r.name + " — " + basis
                    textSize = 13f
                    setOnClickListener {
                        repId = r.id; repName = r.name; repRate = r.rate; repFixed = r.fixed
                        paintRep()
                        recalc()
                        (scroll.parent as? android.app.Dialog)?.dismiss()
                    }
                })
            }
            box.addView(Tokens.action(this, "").apply {
                text = "أضف مندوب جديد"
                setOnClickListener {
                    addRepInline()
                    fill()
                }
            })
        }
        fill()
        Tokens.dialog(this).setTitle("اختر المندوب").setView(scroll).setNegativeButton("إلغاء", null).show()
    }

    /** **مندوب جديد من نفس الشاشة** — الاسم والنسبة والمبلغ الثابت، وبيتحفظ في قايمة المناديب. */
    private fun addRepInline() {
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val name = Tokens.field(this).apply { hint = "اسم المندوب"; textSize = 15f }
        val rate = Tokens.field(this).apply {
            hint = "نسبة ٪ (اختياري)"; textSize = 15f
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
        }
        val fixed = Tokens.field(this).apply {
            hint = "مبلغ ثابت لكل فاتورة (اختياري)"; textSize = 15f
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
        }
        box.addView(name); box.addView(rate); box.addView(fixed)
        Tokens.dialog(this).setTitle("مندوب جديد").setView(box)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("احفظ") { _, _ ->
                val n = name.text.toString().trim()
                if (n.isEmpty()) return@setPositiveButton
                val id = db.saveRep(n, "", Tokens.parseNumber(rate.text) ?: 0.0, Tokens.parseNumber(fixed.text) ?: 0.0)
                val saved = db.rep(id)
                if (saved != null) {
                    repId = saved.id; repName = saved.name; repRate = saved.rate; repFixed = saved.fixed
                    paintRep()
                    recalc()
                }
            }
            .show()
    }

    /** سطر المندوب على الشاشة: الاسم وأساس عمولته. */
    private fun paintRep() {
        val name = repName
        repView.text = when {
            name.isNullOrBlank() -> "المندوب: —"
            repRate > 0 && repFixed > 0 -> "المندوب: $name · " + Tokens.editNumber(repRate) + "٪ + " + Tokens.money(repFixed)
            repRate > 0 -> "المندوب: $name · نسبة " + Tokens.editNumber(repRate) + "٪"
            repFixed > 0 -> "المندوب: $name · ثابت " + Tokens.money(repFixed)
            else -> "المندوب: $name"
        }
    }

    /** اختيار الفاتورة الأصلية للمرتجع: بحث برقم المستند. */
    private fun pickRefInvoice() {
        // **نفس الحارس** (٢ يناير ٢٠٢٧): `fill(null)` بتنادي `db.pageSaleInvoices` — دوسة
        // قبل ما القاعدة تفتح كانت بتقفل التطبيق.
        if (!dbReadyForPicker()) return
        val input = Tokens.field(this).apply { hint = "رقم الفاتورة" }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        fun fill(q: String?) {
            list.removeAllViews()
            // **فواتير بيع بس**: قبل كده كانت المرتجعات نفسها بتظهر كأصل.
            // **النوع جزء من الاستعلام** (مراجعة ١ يناير): الفلتر بعد `LIMIT` كان بيخلّي القايمة
            // فاضية لو آخر ١٥ مستند فيهم مرتجعات أو مشتريات.
            for (inv in db.pageSaleInvoices(0, 15, q)) {
                list.addView(Tokens.action(this, "").apply {
                    text = "${Tokens.ltr(inv.number)} · ${inv.partyName} · ${Paper.money(inv.total)}"
                    textSize = 13f
                    setOnClickListener {
                        refInvoiceId = inv.id
                        // **ضريبة المرتجع بنسبة الفاتورة الأصلية** — مش بنسبة الشركة النهاردة.
                        taxRate = db.invoiceTaxRate(inv.id)
                        refView.text = "الفاتورة الأصلية: ${Tokens.ltr(inv.number)} · ${inv.partyName}" +
                            (if (taxRate != 0.0) " · ضريبة " + taxRateText(taxRate) + "٪" else "")
                        // **المرتجع بياخد أسعار الفاتورة الأصلية وتكلفتها وقت البيع** — مش سعر النهاردة.
                        val src = db.returnSource(inv.id)
                        // **الأصل ومرتجعاته السابقة**: الأساس اللي النصيب بيتحسب عليه.
                        refOrig = src
                        refPrev = db.previousReturns(inv.id)
                        // **إضافات الأصل مش بتتنقل كاملة**: المرتجع بياخد نصيبه منها بنسبة قيمته
                        // (قرار مينا ١ يناير ٢٠٢٧ — القديم كان بينقلها كلها على المرتجع الجزئي، وده
                        // غلط). الحساب في `draft()` لأن الكمية بتتغيّر بعد كده.
                        if (src != null && src.lines.isNotEmpty()) {
                            clearRows()
                            // **الكمية القابلة للترجيع** = الأصل - اللي اترجع قبل كده (عيب ٨).
                            val alreadyReturned = db.returnedQty(inv.id)
                            for (l in src.lines) {
                                addRow(
                                    l.productId, l.productName, l.unit, l.price, l.unitFactor,
                                    unitCost = l.unitCost,
                                    costNote = "من الأصل ${Tokens.ltr(src.number)} · ${Paper.money(l.price)}",
                                    // **خصم السطر بينتقل** (عيب ٧): من غيره المرتجع بيرجّع أكتر من المدفوع.
                                    discountKind = l.discountKind,
                                    discountValue = l.discountValue,
                                )
                            }
                            for (i in src.lines.indices) if (i < rows.size) {
                                val src = src.lines[i]
                                val used = (alreadyReturned[src.productId ?: ""] ?: 0.0)
                                val left = Money.round2(Math.max(src.qty - used / (if (src.unitFactor > 0) src.unitFactor else 1.0), 0.0))
                                rows[i].qty.setText(if (left == Math.floor(left)) left.toLong().toString() else left.toString())
                            }
                            // **الطرف من الأصل** لو الشاشة لسه فاضية — وبيبان في خانته ويتعدّل عادي.
                            if (partyId == null && !src.partyId.isNullOrBlank()) {
                                partyId = src.partyId
                                partyName.setText(src.partyName)
                            }
                        }
                        recalc()
                        (scroll.parent as? android.app.Dialog)?.dismiss()
                    }
                })
            }
        }
        input.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(s: android.text.Editable?) = fill(s?.toString())
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        fill(null)
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(input)
            addView(scroll)
        }
        Tokens.dialog(this).setTitle("الفاتورة الأصلية").setView(box).setNegativeButton("إلغاء", null).show()
    }

    private fun load(id: String) {
        val d = db.invoiceDetail(id) ?: return
        type = d.type
        partyId = d.partyId
        partyName.setText(d.partyName)
        discount.setText(d.discount.toString())
        extra.setText(d.extraCharges.toString())
        paid.setText(d.paidStored.toString())
        // **الفاتورة بتتفتح بتاريخها**: التاريخ المخزّن بيتحوّل ليوم القاهرة، فالتعديل ما بينقلش
        // الفاتورة لليوم.
        invoiceDate = try {
            java.time.Instant.parse(d.createdAt).atZone(cairoZone()).toLocalDate().toString()
        } catch (e: Throwable) {
            d.createdAt.take(10).takeIf { it.length == 10 }
        }
        dateView?.text = dateLabel()
        notes.setText(d.notes ?: "")
        footerNote.setText(d.footerNote ?: "")
        refund.setText(d.refundCash.toString())
        refInvoiceId = d.refInvoiceId
        val refId = d.refInvoiceId
        if (refId != null) refView.text = "الفاتورة الأصلية: " + (db.invoiceNumber(refId) ?: refId)
        for (p in d.paidParts) partFields[p.method]?.setText(p.amount.toString())
        repId = d.repId
        repName = d.repName
        repRate = d.commissionRate
        repFixed = d.commissionFixed
        paintRep()
        storedTotal = d.total
        storedTax = d.taxAmount
        // **نوع المستند وعلم مدفوعيته وأثره على الرصيد وقت الفتح** — أي تغيير بعد كده لازم
        // يبان بالرقم قبل الحفظ، وإلا تحويل آجل↔نقدي بيمسح أو بيخلق دين بالسكوت.
        loadedType = d.type
        val meta = db.dumpQuery(
            "SELECT COALESCE(payment_recorded,0), COALESCE(party_effect,0) FROM invoices WHERE id = ? LIMIT 1",
            listOf(id),
        ).firstOrNull()
        loadedRecorded = ((meta?.get(0) as? Number)?.toInt() ?: 0) != 0
        loadedEffect = (meta?.get(1) as? Number)?.toDouble() ?: 0.0
        taxRate = d.taxRate
        extraRaw = d.extraChargesRaw
        loadedExtra = d.extraCharges
        // **السطر بيتحمّل بمعرّف صنفه ومعامل وحدته وتكلفته وتاريخ صلاحيته**: من غيرهم التعديل
        // بيفصل الفاتورة عن المخزون وعن تشغيلات الصلاحية، وتكلفة البيع بتتغيّر مع كارت الصنف.
        // وسعره تاريخي (يدوي) — عروض الكميات ما بتغيّرش سعر فاتورة محفوظة.
        for (l in d.lines) addRow(l.productId, l.productName, l.unit, l.price, l.unitFactor, unitCost = l.unitCost, expiry = l.expiry, manual = true)
        // الكميات من المستند نفسه
        for (i in d.lines.indices) if (i < rows.size) {
            val q = d.lines[i].qty
            rows[i].qty.setText(if (q == Math.floor(q)) q.toLong().toString() else q.toString())
            // **خصم السطر زي ما هو محفوظ** — الفاتورة القديمة بتتفتح بأرقامها.
            rows[i].discountKind = d.lines[i].discountKind
            rows[i].discountValue = d.lines[i].discountValue
            rows[i].promoName = d.lines[i].promoName
            rows[i].promoSaved = d.lines[i].promoSaved
            paintDiscount(rows[i])
        }
        paintTypes()
        linesDirty = false
        paidTouched = false
        recalc()
    }

    // ---------- #40: المسودة ----------

    /**
     * **حفظ المسودة مع كل تغيير** (قاعدة الويب `new-invoice.tsx:1503`: «المسودة بتتكتب مع كل
     * تغيير، مش بعد فترة سكون»): أي كتابة أو بند بيفتح `recalc`، فالمسودة بتتحدّث على طول.
     * التعديل مش مسودة — بيتحفظ على المستند نفسه.
     */
    private fun persistDraft() {
        if (!::db.isInitialized || saving || restoringDraft) return
        if (invoiceId != null) return
        val rowsJson = org.json.JSONArray()
        for (r in rows) {
            rowsJson.put(
                org.json.JSONObject().apply {
                    put("pid", r.productId)
                    put("name", r.name)
                    put("unit", r.unit)
                    put("factor", r.factor)
                    put("qty", num(r.qty))
                    put("price", num(r.price))
                    put("cost", r.unitCost)
                    put("expiry", r.expiry)
                }
            )
        }
        val empty = rows.isEmpty() && partyName.text.isNullOrBlank() &&
            discount.text.isNullOrBlank() && notes.text.isNullOrBlank()
        if (empty) {
            InvoiceDraftStore.clear(this)
            return
        }
        val o = org.json.JSONObject().apply {
            put("type", type)
            put("partyId", partyId)
            put("partyName", partyName.text.toString())
            put("discount", discount.text.toString())
            put("extra", extra.text.toString())
            put("paid", paid.text.toString())
            put("notes", notes.text.toString())
            put("footer", footerNote.text.toString())
            put("rows", rowsJson)
            put("at", java.time.Instant.now().toString())
        }
        InvoiceDraftStore.save(this, type, o.toString())
    }

    /** مسودة محفوظة بتتعرض **كسؤال** — مش بتتحط فوق الشاشة من غير ما نقول. */
    private fun offerDraft() {
        val json = InvoiceDraftStore.json(this) ?: return
        val savedType = InvoiceDraftStore.type(this)
        // مسودة نوعها مختلف بتستنى على شاشتها: مسودة شراء ما تترجعش كفاتورة بيع.
        if (savedType != null && savedType != type) return
        val o = try {
            org.json.JSONObject(json)
        } catch (e: Throwable) {
            InvoiceDraftStore.clear(this)
            return
        }
        val n = o.optJSONArray("rows")?.length() ?: 0
        val who = o.optString("partyName").ifBlank { "بدون طرف" }
        if (n == 0 && o.optString("partyName").isBlank()) {
            InvoiceDraftStore.clear(this)
            return
        }
        Tokens.dialog(this)
            .setTitle("فيه فاتورة لسه مكتوبة")
            .setMessage("مسودة محفوظة: $who · $n صنف. تكمّلها؟")
            .setNegativeButton("امسحها") { _, _ -> InvoiceDraftStore.clear(this) }
            .setPositiveButton("كمّل") { _, _ -> restoreDraft(o) }
            .show()
    }

    /** تعمير المسودة على الشاشة — بنودها وأرقامها زي ما اتكتبت بالحرف. */
    private fun restoreDraft(o: org.json.JSONObject) {
        restoringDraft = true
        try {
            partyId = o.optString("partyId").ifBlank { null }
            partyName.setText(o.optString("partyName"))
            discount.setText(o.optString("discount"))
            extra.setText(o.optString("extra"))
            paid.setText(o.optString("paid"))
            notes.setText(o.optString("notes"))
            footerNote.setText(o.optString("footer"))
            val arr = o.optJSONArray("rows") ?: org.json.JSONArray()
            for (i in 0 until arr.length()) {
                val r = arr.getJSONObject(i)
                val before = rows.size
                addRow(
                    productId = r.optString("pid").ifBlank { null },
                    name = r.optString("name"),
                    unit = r.optString("unit").ifBlank { null },
                    price = r.optDouble("price", 0.0),
                    factor = r.optDouble("factor", 1.0).takeIf { it > 0.0 } ?: 1.0,
                    unitCost = if (r.isNull("cost")) null else r.optDouble("cost"),
                    expiry = r.optString("expiry").ifBlank { null },
                    // المسودة شغل بإيده: سعرها وسعر السطر ما يتغيّروش من عروض الكميات.
                    manual = true,
                )
                if (rows.size > before) {
                    val q = r.optDouble("qty", 1.0)
                    rows.last().qty.setText(if (q == Math.floor(q)) q.toLong().toString() else q.toString())
                }
            }
            linesDirty = true
        } finally {
            restoringDraft = false
        }
        recalc()
    }

    override fun onPause() {
        super.onPause()
        // آخر كتابة قبل الخروج لازم تكون في المسودة (الخروج مش دايمًا بيمر على `recalc`).
        try {
            persistDraft()
        } catch (ignored: Throwable) {
        }
    }

    /** للاختبار: نفس المسار اللي الشاشة بتحفظ بيه، من غير لمس الواجهة. */
    internal fun draftForTest(): BackupStore.InvoiceDraft = draft()

    internal fun setTypeForTest(t: String) {
        type = t
        paintTypes()
        recalc()
    }

    internal fun setPaidForTest(v: String) {
        paid.setText(v)
    }

    internal fun setPartyForTest(id: String?, name: String) {
        partyId = id
        partyName.setText(name)
    }

    /** للاختبار: بند كامل زي ما الشاشة بتضيفه، بتاريخ صلاحية أو من غيره. */
    internal fun addLineForTest(name: String, qty: Double, price: Double, expiry: String? = null) {
        addRow(null, name, "قطعة", price, 1.0, expiry = expiry)
        rows.last().qty.setText(qty.toString())
    }

    /** للاختبار: التاريخ اللي على البند كما هو على الشاشة. */
    internal fun lineExpiryForTest(index: Int): String? = rows.getOrNull(index)?.expiry

    /** المستخدم أكّد إن التاريخ المستقبلي مقصود — التحذير بيظهر مرة واحدة للحفظة دي. */
    private var futureDateConfirmed = false

    private fun save() {
        if (!dbReady()) return
        // **النسبة الوقتية عند الحفظ**: فاتورة جديدة (مش تعديل ولا مرتجع) بتاخد نسبة الشركة
        // لحظة الحفظ، مش لحظة فتح الشاشة — لو المستخدم راح غيّرها في الإعدادات ورجع، المستند
        // لازم يتجمّد على اللي شافه وقت الحفظ. التعديل والمرتجع بيفضلوا على نسبتهم المحفوظة.
        if (invoiceId == null && refInvoiceId == null) {
            taxRate = db.taxRate()
            recalc()
        }
        val d = draft()
        if (d.lines.isEmpty()) {
            Tokens.dialog(this).setMessage("الفاتورة مالهاش أصناف").setPositiveButton("تمام", null).show()
            return
        }
        // **الخصم ما يعديش الإجمالي** (١ يناير ٢٠٢٧): فاتورة بخصم أكبر من إجماليها بتطلع سالبة،
        // ودي حصلت فعلًا في بيانات مينا من البرنامج القديم. هنا بنمنعها قبل الحفظ.
        val subtotal = Money.round2(d.lines.sumOf { it.qty * it.price })
        if (InvoiceGuards.discountOverSubtotal(subtotal, d.discount)) {
            Tokens.dialog(this)
                .setTitle("الخصم أكبر من إجمالي الفاتورة")
                .setMessage(
                    "الإجمالي قبل الخصم " + Paper.money(subtotal) + " والخصم " + Paper.money(d.discount) +
                        " — يعني الفاتورة هتطلع بإجمالي سالب. صحّح الخصم الأول."
                )
                .setPositiveButton("تمام", null)
                .show()
            return
        }
        // **تحذير التاريخ المستقبلي** (ob-97): تحذير مش منع. فاتورة تاريخها بعد النهاردة (غلطة
        // سنة في المنتقي) بتقفز فوق كل الفواتير في القايمة، وبتدخل كشف الحساب والرصيد الحالي —
        // يعني رصيد العميل غلط من أول يوم ومحدش يعرف السبب. فيه حالات مشروعة، فبنسأل مش بنمنع.
        val futureDay = invoiceDate?.let {
            try {
                java.time.LocalDate.parse(it).isAfter(java.time.LocalDate.now(cairoZone()).plusDays(1))
            } catch (e: Throwable) {
                false
            }
        } ?: false
        if (futureDay && !futureDateConfirmed) {
            Tokens.dialog(this)
                .setTitle("تاريخ بعد النهاردة")
                .setMessage("تاريخ المستند بعد النهاردة — متأكد؟ هيتحسب في كشف الحساب والرصيد بالتاريخ ده.")
                .setNegativeButton("رجوع", null)
                .setPositiveButton("متأكد") { _, _ ->
                    futureDateConfirmed = true
                    save()
                }
                .show()
            return
        }
        // **شراء بدون مورد** (زي الويب): البضاعة بتدخل المخزن من غير طرف — الطرف اختياري في
        // الشراء زي البيع النقدي. البيع الآجل والمرتجعات لسه بتطلب طرف.
        val partyOptional = type == "cash_sale" || type == "purchase"
        if (d.partyId == null && d.partyName.isEmpty() && !partyOptional) {
            Tokens.dialog(this).setMessage("اكتب اسم الطرف أو اختاره من القايمة").setPositiveButton("تمام", null).show()
            return
        }
        // **حد الائتمان**: المندوب بيتوقف هنا. المالك والمدير بيكمّلوا بعد التأكيد تحت.
        if (lastCreditBlock) {
            Tokens.dialog(this)
                .setMessage("مش هينفع تحفظ: " + lastGuardText + "\n\nقلّل الكمية أو خلّي المالك/المدير يعمل الفاتورة.")
                .setPositiveButton("تمام", null)
                .show()
            return
        }
        // **مرتجع بدون أصل**: المالك والمدير بس (قاعدة الويب `new-invoice.tsx:3566`) — منع مش تحذير.
        InvoiceGuards.returnNeedsOriginal(type, refInvoiceId != null, StoreInfo.roleOf(this))?.let { why ->
            Tokens.dialog(this).setMessage(why).setPositiveButton("تمام", null).show()
            return
        }
        // **ممنوع مرتجع أكبر من اللي اتباع** (عيب ٨): السقف لكل بند = كمية الأصل - اللي اترجع قبل كده.
        if (isReturn(type) && refOrig != null) {
            val already = refInvoiceId?.let { db.returnedQty(it) } ?: emptyMap()
            val over = StringBuilder()
            // **السقف لكل صنف مش لكل سطر** (عيب، ١ يناير ٢٠٢٧): نفس الصنف ممكن يكون على أكتر
            // من سطر. أصل ١٠+٥ والمستخدم رفع السطرين لـ١٠ و١٠ كان يعدّي — ٢٠ من ١٥ — والمخزون
            // يزيد غلط. بنجمع المطلوب والمتاح **بالوحدة الأساسية** لكل صنف، وبعدين نقارن مرة.
            fun base(qty: Double, factor: Double): Double = qty * (if (factor > 0) factor else 1.0)
            val origBase = HashMap<String, Double>()
            for (l in refOrig!!.lines) {
                val pid = l.productId ?: continue
                origBase[pid] = (origBase[pid] ?: 0.0) + base(l.qty, l.unitFactor)
            }
            val askedBase = HashMap<String, Double>()
            for (r in rows) {
                val pid = r.productId ?: continue
                askedBase[pid] = (askedBase[pid] ?: 0.0) + base(num(r.qty), r.factor)
            }
            val said = HashSet<String>()
            for (r in rows) {
                val pid = r.productId ?: continue
                if (!said.add(pid)) continue
                val orig = origBase[pid] ?: continue
                // **المقارنة بالوحدة الأساسية** (مراجعة ١ يناير): الأصل بيتخزن بوحدته وكميته،
                // والسطر ممكن المستخدم يغيّر وحدته من زرار الوحدة. المتاح بيرجع بوحدة السطر.
                val asked = askedBase[pid] ?: continue
                val leftInRowUnit = ReturnShares.overCapLeftBase(
                    origBase = orig,
                    alreadyReturnedBase = already[pid] ?: 0.0,
                    askedBase = asked,
                    rowUnitFactor = r.factor,
                )
                if (leftInRowUnit != null) {
                    val unitText = r.unit?.takeIf { it.isNotBlank() }?.let { " " + it } ?: ""
                    val askedInRowUnit = if (r.factor > 0) asked / r.factor else asked
                    if (over.isNotEmpty()) over.append("\n")
                    over.append("«${r.name}»: المتاح للترجيع ${Paper.qtyText(leftInRowUnit)}$unitText، وانت كاتب ${Paper.qtyText(askedInRowUnit)}")
                }
            }
            if (over.isNotEmpty()) {
                Tokens.dialog(this)
                    .setMessage("المرتجع أكبر من اللي اتباع:\n$over")
                    .setPositiveButton("تمام", null)
                    .show()
                return
            }
        }
        val id = invoiceId
        val totalText = Paper.money(d.total)
        val msg = if (id == null) {
            "هتتحفظ فاتورة جديدة بإجمالي $totalText"
        } else if (!linesDirty && storedTotal != null && Math.abs(storedTotal!! - d.computedTotal) > 0.004) {
            "هيتحفظ بنفس الإجمالي المحفوظ $totalText (البنود ما اتغيّرتش)"
        } else {
            "هيتحفظ بإجمالي $totalText (من البنود" + (if (d.tax != 0.0) " + ضريبة القيمة المضافة ${Paper.money(d.tax)}" else "") + ")"
        }
        // **تغيير النوع بيحرّك رصيد الطرف**: بنقول الفرق بالرقم قبل الحفظ — من غير ما فلوس تتحرك.
        val typeWarning = run {
            val was = loadedType ?: return@run ""
            if (invoiceId == null || type == was) return@run ""
            val before = loadedEffect ?: 0.0
            val after = invoiceEffect(type, d.total, d.paidTotal, d.paymentRecorded, d.refundCash)?.amount ?: 0.0
            val diff = Money.round2(after - before)
            if (Math.abs(diff) <= 0.004) return@run ""
            val wasName = types.firstOrNull { it.first == was }?.second ?: was
            val nowName = types.firstOrNull { it.first == type }?.second ?: type
            "⚠ النوع اتغيّر من «$wasName» لـ«$nowName» — رصيد الطرف هيتغيّر بـ ${Paper.money(diff)} من غير ما فلوس تتحرك."
        }
        // **التحذير جزء من رسالة الحفظ**: لو فيه بيع تحت التكلفة أو كمية أكبر من المتاح،
        // المستخدم بيقراه هنا قبل ما يدوس «احفظ» — تحذير مش منع.
        val warnings = listOf(typeWarning, lastGuardText).filter { it.isNotEmpty() }
        val fullMsg = if (warnings.isEmpty()) msg else msg + "\n\n" + warnings.joinToString("\n\n⚠ ")
        Tokens.dialog(this)
            .setMessage(fullMsg)
            .setNegativeButton("رجوع", null)
            .setPositiveButton("احفظ") { dialog, _ ->
                if (saving) return@setPositiveButton
                saving = true
                (dialog as? AlertDialog)?.getButton(AlertDialog.BUTTON_POSITIVE)?.isEnabled = false
                // **الحفظ بره خيط الواجهة**: الحساب كله (سلسلة + أرصدة + ملف) بيتعمل مرة واحدة،
                // والشاشة بتفضل مستجيبة بشريط «بيحفظ…».
                val progress = android.app.ProgressDialog.show(this, "", "بيحفظ…", true, false)
                Thread {
                    val error = try {
                        // **بنقفل الشاشة مش بنفتح شاشة جديدة**: اللي تحتها (الفاتورة أو القايمة)
                        // بيعيد تحميل نفسه في `onResume`، فمافيش شاشات قديمة متراكمة ولا أرقام بايتة.
                        if (id == null) {
                            db.saveInvoice(d, newId)
                        } else {
                            // **الفشل الصامت ممنوع**: `updateInvoice` بترجّع false لما المستند يكون
                            // اتشال (استعادة أو شاشة تانية). قبل كده كنا بنقفل الشاشة والبيانات تضيع.
                            // **مستند حد تاني؟** (٢ يناير ٢٠٢٧): المندوب يعدّل شغله هو بس.
                            val owner = try { db.invoiceDetail(id)?.repId } catch (e: Throwable) { null }
                            if (!StoreInfo.canSee(this, owner)) {
                                throw IllegalStateException("المستند ده مش بتاعك — كل مندوب بيعدّل شغله هو.")
                            }
                            if (!db.updateInvoice(id, d)) {
                                throw IllegalStateException("المستند مش موجود — يمكن اتشال من شاشة تانية. مفيش حاجة اتحفظت.")
                            }
                        }
                        // **سطر واحد في سجل النشاط بعد نجاح الحفظ بس** (قرار الوالد، ٢ يناير ٢٠٢٧):
                        // جوه `try` لوحده — لو التسجيل فشل، الحفظ اللي نجح خلاص ما بيتلمسش.
                        try {
                            val savedId = id ?: newId
                            val num = db.sql
                                .query("SELECT COALESCE(number,'') FROM invoices WHERE id = ? LIMIT 1", listOf(savedId))
                                .firstOrNull()?.get(0) as? String ?: ""
                            val typeLabel = types.firstOrNull { it.first == type }?.second ?: type
                            ActivityLogWrite.record(
                                db,
                                savedId,
                                ActivityLogWrite.DOC_INVOICE,
                                if (id == null) "إنشاء" else "تعديل",
                                typeLabel + (if (num.isBlank()) "" else " رقم " + num),
                                Paper.money(d.total) + (if (d.partyName.isBlank()) "" else " — " + d.partyName),
                            )
                        } catch (ignored: Throwable) {}
                        // **المسودة بتتمسح بعد الحفظ**: المستند بقى في القاعدة، مفيش شغل معلّق.
                        // **إعلان التخطي بعد نجاح الحفظ بس** (قرار مينا، ١ يناير ٢٠٢٧): الفشل
                        // بيروح للرسالة تحت من غير أي إعلان، ولو مفيش إعلان جاهز `afterSave`
                        // بتنفّذ `finish()` على طول فالشاشة بتقفل في نفس اللحظة.
                        runOnUiThread {
                            InvoiceDraftStore.clear(this)
                            progress.dismiss()
                            AdsInterstitial.afterSave(this, adsScreen) { finish() }
                        }
                        null
                    } catch (e: Throwable) {
                        e
                    }
                    if (error != null) {
                        // **الفشل بيسيب أثر** (#143): رسالة للمستخدم في الشاشة، وسطر في سجل الأخطاء.
                        CrashLog.record(this, "save", "ماحفظتش: " + (error.message ?: error.javaClass.simpleName), error.stackTraceToString())
                        runOnUiThread {
                            saving = false
                            progress.dismiss()
                            Tokens.dialog(this)
                                .setMessage("ماحفظتش: ${error.message}")
                                .setPositiveButton("تمام", null)
                                .show()
                        }
                    }
                }.start()
            }
            .show()
    }
}
