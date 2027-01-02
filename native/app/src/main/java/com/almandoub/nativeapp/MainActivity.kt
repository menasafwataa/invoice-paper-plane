package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.os.Debug
import android.os.SystemClock
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.ScrollView
import android.widget.TextView
import java.io.File
import java.io.FileOutputStream
import com.almandoub.nativeapp.backup.BackupLimits
import com.almandoub.nativeapp.backup.copyBounded

/**
 * أول شاشة في النسخة الـnative: قايمة الفواتير صفحة صفحة من القاعدة، بحث، وفتح فاتورة.
 * وفوقها القياس: زمن الفتح، زمن أول صفحة، حجم القاعدة، والذاكرة.
 */
class MainActivity : Activity() {

    /** **بناء الشريط السفلي** — بيتخزّن عشان يتعاد بعد فتح القاعدة (زي البلاطات). */
    private var dockBuilder: (() -> Unit)? = null

    private lateinit var db: BackupStore
    private lateinit var list: ListView
    private lateinit var stats: TextView
    private lateinit var search: EditText
    private lateinit var adapter: ArrayAdapter<String>
    private lateinit var empty: TextView
    private var tilesBox: LinearLayout? = null

    /** الطلب جه قبل ما القايمة تتبني — بننفّذه أول ما الصفحة الأولى توصل. */
    private var pendingScrollToInvoices = false

    private companion object {
        /**
         * **ارتفاع البلاطة** (dp) — ثابت لكل البلاطات على كل الشاشات.
         *
         * قبل كده كان `WRAP_CONTENT`: على تليفون مينا مجموع الهيدر والقايمة عدّى الشاشة،
         * فآخر سطر اتقاس بالمساحة الفاضلة وطلع شريط رفيع من غير نص.
         */
        const val TILE_HEIGHT_DP = 96
    }
    /** حاوية بانر الإعلان تحت الدوك — `null` على جهاز مدفوع أو لو الإعلانات مقفولة. */
    private var adSlot: LinearLayout? = null

    private val items = ArrayList<String>()
    private val ids = ArrayList<String>()
    private var offset = 0
    private var loading = false
    private var exhausted = false
    private var query: String? = null
    /** **الفلتر محفوظ مع الشاشة**: بيرجع زي ما هو لما ترجع للقايمة، ومحفوظ في الإعدادات كمان. */
    private var filter = BackupStore.InvoiceFilter()
    private var filterButton: TextView? = null
    /** اسم الطرف المختار في الفلتر — عشان الزرار يوريه من غير استعلام كل مرة. */
    private var filterPartyName: String? = null
    // **كروت الرئيسية الأربعة** (٢ يناير ٢٠٢٧): الأرقام بتتكتب فيهم من `db.homeCards` —
    // نفس مصدر شاشة الحسابات والتقارير، مفيش كارت بيحسب بنفسه.
    private var cardToday: TextView? = null
    private var cardMonth: TextView? = null
    private var cardSupplier: TextView? = null
    private var cardCustomer: TextView? = null
    private var cardCustomerNote: TextView? = null
    private var pssLogged = false
    private var cancelImport: Button? = null
    private var retryButton: Button? = null
    private var resetButton: Button? = null
    private val cancelFlag = java.util.concurrent.atomic.AtomicBoolean(false)

    private val t0 = SystemClock.uptimeMillis()
    private var dbOpenMs = -1L
    private var firstPageMs = -1L
    private var count = 0

    private val pageSize = 50

    override fun onCreate(savedInstanceState: Bundle?) {
        // **القفل قبل أي حاجة**: لو فيه رقم سري ومدة القفل عدّت، الشاشة دي ما بتتبنيش أصلًا —
        // شاشة القفل هي اللي تفتح (قرار مينا ٢ يناير ٢٠٢٧). البصمة أول طريق، والرقم بديل.
        if (PinStore.shouldLock(this)) {
            startActivity(android.content.Intent(this, LockActivity::class.java))
            finish()
            super.onCreate(savedInstanceState)
            return
        }
        super.onCreate(savedInstanceState)
        // **استرداد الملكية الأول** (٢ يناير ٢٠٢٧): كان بعد بوابة العضوية، فجهاز محتاج استرداد
        // ملكية (ترخيص سليم + مش مالك) كان بيتقفل قبل ما يتصلح. الاسترداد بيفصل الجهاز عن العضو
        // كمان، فالبوابة بعديه بتشوف الحالة الصح.
        StoreInfo.applyOwnershipRecovery(this)
        // **بوابة العضوية**: العضو المتشال أو المقفول ما بيفتحش الرئيسية — شاشة واحدة بس.
        if (MemberGate.closed(this)) return
        // **أول فتح**: اسم المحل والتليفون إلزامي، وبعد كده الشاشة العادية.
        if (!StoreInfo.firstOpenDone(this)) {
            startActivity(Intent(this, FirstOpenActivity::class.java))
            finish()
            return
        }
        // أي خطأ في بناء الشاشة يظهر على الشاشة، مش يقفل التطبيق.
        try {
            buildUi()
            // **افتح على آخر شاشة كان فيها** (١ يناير ٢٠٢٧): بنبني الشاشة دي الأول (رخيصة،
            // من غير قاعدة) وبعدين نروح للشاشة اللي كان عليها — فالرجوع بيرجع هنا زي العادي.
            // **والتوجيه يستنى فتح القاعدة في الخلفية** (`getAsync`): لو رحنا على طول،
            // الشاشة التانية بتنادي `AndroidDb.get()` على الـmain thread وتجمّد ٣٣٥ مللي
            // (أو ٥٫٣ ثانية لو الترقية الكاملة اشتغلت).
            val last = StoreInfo.lastScreen(this)
            if (last == "parties" || last == "inventory" || last == "vouchers") {
                AndroidDb.getAsync(this) {
                    runOnUiThread {
                        if (isFinishing || isDestroyed) return@runOnUiThread
                        when (last) {
                            "parties" -> startActivity(Intent(this, PartiesActivity::class.java))
                            "inventory" -> startActivity(Intent(this, InventoryActivity::class.java))
                            "vouchers" -> startActivity(Intent(this, VouchersActivity::class.java))
                        }
                    }
                }
            }
        } catch (e: Throwable) {
            val tv = TextView(this).apply {
                // **مفيش كلمة تقنية للمستخدم** (٢ يناير ٢٠٢٧): اسم الكلاس والرسالة الخام
                // بيروحوا للسجل، واللي على الشاشة كلام مفهوم.
                text = "مش قادر أفتح الشاشة. بياناتك زي ما هي — اقفل البرنامج وافتحه تاني."
                textSize = 14f
                setPadding(24, 48, 24, 24)
            }
            setContentView(tv)
        }
    }

    /** مفتاح الشاشة في قرار الإعلانات — البانر في كل شاشة. */
    private val adsScreen: String get() = "MainActivity"

    override fun onDestroy() {
        // **البانر بيتدمر مع الشاشة**: الرئيسية بتتعاد كل مرة ترجع لها.
        AdsBanner.release(adSlot)
        adSlot = null
        super.onDestroy()
    }

    private fun buildUi() {

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }

        stats = TextView(this).apply {
            setPadding(24, 24, 24, 8)
            textSize = 13f
            setTextColor(Tokens.textFaint)
            // **مفيش كلمة «بيحمّل»**: الشاشة بتبان كاملة والأرقام بتتملأ لما تجهز.
            text = ""
        }
        root.addView(stats)
        retryButton = Button(this).apply {
            text = "إعادة المحاولة"
            visibility = View.GONE
            setOnClickListener { openDatabase() }
        }
        root.addView(retryButton)
        resetButton = Button(this).apply {
            text = "قاعدة جديدة (بعد نسخة احتياطية)"
            visibility = View.GONE
            setOnClickListener { confirmReset() }
        }
        root.addView(resetButton)

        // **كروت الرئيسية الأربعة** (طلب مينا ٢ يناير ٢٠٢٧، زي الصورة اللي بعتها): كارت بحد
        // علوي ملوّن، عنوان صغير فوق، الرقم كبير في النص، وشيب العملة تحت. الأربعة من مصدر واحد
        // (`BackupStore.homeCards`): البيع بتعريف التقارير (بيع ناقص مرتجع)، والأرصدة بنفس
        // `SUM(balance)` اللي شاشة الحسابات بتعرضه.
        val cardsGrid = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        // الصف الأول: بيع اليوم (يمين) · بيع الشهر (شمال)
        val rowOne = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        // **الكروت بتفتح مكانها** (٢ يناير ٢٠٢٧): بيع اليوم والشهر → تقرير المبيعات للفترة،
        // وكروت الأرصدة → شاشة الحسابات على النوع بتاعها.
        val todayCard = statCard("بيع اليوم", Tokens.accentDark, chipLabel = null) {
            openSalesReport(java.time.LocalDate.now(BackupStore.CAIRO).toString())
        }
        cardToday = todayCard.second
        val monthCard = statCard("بيع الشهر", Tokens.accentDark, chipLabel = null) {
            val anchor = java.time.LocalDate.now(BackupStore.CAIRO).toString()
            openSalesReport(Period.month(anchor).from)
        }
        cardMonth = monthCard.second
        rowOne.addView(todayCard.first, cardWeight(0, 0, 0, 6))
        rowOne.addView(monthCard.first, cardWeight(6, 0, 0, 0))
        cardsGrid.addView(rowOne, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        // الصف التاني: مستحقات الموردين (يمين، «علينا») · مستحقات العملاء (شمال، «لنا»)
        val rowTwo = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(0, dp(8), 0, 0)
        }
        val supplierCard = statCard("مستحقات الموردين", Tokens.warningDark, chipLabel = "علينا") {
            startActivity(Intent(this@MainActivity, PartiesActivity::class.java).putExtra("kind", "supplier"))
        }
        cardSupplier = supplierCard.second
        val customerCard = statCard("مستحقات العملاء", Tokens.coralDark, chipLabel = "لنا") {
            startActivity(Intent(this@MainActivity, PartiesActivity::class.java).putExtra("kind", "customer"))
        }
        cardCustomer = customerCard.second
        cardCustomerNote = customerCard.third
        rowTwo.addView(supplierCard.first, cardWeight(0, 0, 0, 6))
        rowTwo.addView(customerCard.first, cardWeight(6, 0, 0, 0))
        cardsGrid.addView(rowTwo, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        // **كل اللي فوق القايمة بقى «هيدر» جوه القايمة نفسها** (٢ يناير ٢٠٢٧): على تليفون مينا
        // (٧٢٠×١٦٠٤) مجموع الهيدر + القايمة كان أكبر من الشاشة، فآخر سطر بلاطات كان بيتقاس
        // بالمساحة الفاضلة (AT_MOST) ويرجع «pill» من غير نص. الهيدر بيسكرول مع القايمة،
        // فمفيش سطر بيتضغط ومفيش بلاطة بتتقص.
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        header.addView(cardsGrid, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            setMargins(16, 8, 16, 12)
        })

        // **مفيش شريط بيتسحب**: اللي محتاجه في الشاشة الأولى لازم يبان من غير سحب. الزراير
        // بتتوزّع على سطور (٣ في السطر) وكلها ظاهرة، والبحث في سطر لوحده تحتها.
        // **البلاطات بتتبني بعد ما القاعدة تفتح** (`rebuildTiles`) — عشان `StoreInfo.can`
        // تقرا تخصيص الصلاحيات من القاعدة مش افتراضي الدور.
        tilesBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(8), 0, dp(8), 4)
        }
        header.addView(tilesBox, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        search = Tokens.field(this).apply {
            hint = getString(R.string.search_hint)
            background = Tokens.plate(this@MainActivity, Tokens.surface, Tokens.border)
            setPadding(dp(14), dp(10), dp(14), dp(14))
            textSize = 14f
        }
        header.addView(search, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        // **صف الفلتر**: الزرار بيقول الفلتر الشغّال، ودوسه بيفتح الاختيارات. الفلتر كله
        // بيتنفّذ في SQL على كل النتائج، مش على الصفحة اللي متحمّلة.
        val filterChip = TextView(this).apply {
            textSize = 13f
            setPadding(dp(14), dp(8), dp(14), dp(8))
            setTextColor(Tokens.textPrimary)
            background = Tokens.plate(this@MainActivity, Tokens.surface, Tokens.border)
            setOnClickListener { openFilterDialog() }
        }
        filterButton = filterChip
        val filterRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(8), dp(6), dp(8), dp(2))
            addView(filterChip, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        header.addView(filterRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        updateFilterLabel()
        // **عندي كود دخول** — للجهاز الجديد اللي داخل بكود من صاحب الحساب.
        header.addView(Tokens.action(this, "عندي كود دخول").apply {
            setOnClickListener { startActivity(Intent(this@MainActivity, JoinActivity::class.java)) }
        })

        empty = TextView(this).apply {
            textSize = 14f
            setTextColor(Tokens.textMuted)
            gravity = Gravity.CENTER
            setPadding(dp(24), dp(20), dp(24), dp(24))
            visibility = View.GONE
        }
        // **الرسالة جوّه الهيدر، مش واخدة نص الشاشة** (٢ يناير ٢٠٢٧): كانت بتتضاف لـ`root`
        // بارتفاع 0 ووزن 1، فبتاخد نص الشاشة وتحزق الجريد (٢٢ بلاطة = الهيدر) تحت الأوضة —
        // على حساب فاضي المستخدم ما كانش بيشوف البلاطات خالص.
        // ومش `list.emptyView` كمان: القايمة عندها هيدر، فعدّادها مش بيبقى صفر أبدًا والـ
        // `emptyView` ما بيظهرش — بنتحكم في الظهور من العدّاد في `loadPage`.
        header.addView(empty, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        list = ListView(this)
        list.layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
        )
        // **الهيدر بيسكرول مع القايمة**: مفيش سطر بيتضغط لما الشاشة تبقى قصيرة.
        list.addHeaderView(header, null, false)
        root.addView(list)
        // **الزرار العايم ما يغطّيش سطر**: القايمة بتسيب تحتها مساحة الزرار (٥٨) + ١٦،
        // وإلا آخر فاتورة بتستخبى وراه.
        // الدوك (٦٢dp) + الزرار العايم (٥٨dp) + هامش — الأرقام هنا لأن الدوك بيتبني تحت.
        list.setPadding(dp(8), 0, dp(8), dp(62 + 58 + 24))
        list.clipToPadding = false

        // **سطر الفاتورة كارت من الثيم**: بلاطة ورقية بحافة وظل، الاسم والرقم يمين،
        // والمبلغ بخط عريض شمال، وتحته التاريخ والنوع. مفيش صور ولا بلور.
        adapter = object : ArrayAdapter<String>(this, android.R.layout.simple_list_item_2, android.R.id.text1, items) {
            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                val raw = items[position]
                val parts = raw.split("\u0001")
                val head = parts.getOrNull(0).orEmpty().split(" · ")
                val tail = parts.getOrNull(1).orEmpty().split(" · ")
                val number = head.getOrNull(0).orEmpty()
                val party = head.getOrNull(1).orEmpty()
                val amount = tail.getOrNull(0).orEmpty()
                val meta = tail.drop(1).joinToString(" · ")
                val remainingText = parts.getOrNull(2).orEmpty()

                val card = LinearLayout(this@MainActivity).apply {
                    orientation = LinearLayout.HORIZONTAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    background = Tokens.plate(this@MainActivity, Tokens.surface, Tokens.border)
                    setPadding(dp(12), dp(8), dp(12), dp(14))
                }
                val right = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL }
                right.addView(
                    TextView(this@MainActivity).apply {
                        text = party.ifBlank { number }
                        textSize = 15f
                        setTextColor(Tokens.textPrimary)
                        setTypeface(Fonts.weight(this@MainActivity, Fonts.BOLD))
                        maxLines = 2
                    },
                )

                card.addView(right, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

                val left = LinearLayout(this@MainActivity).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.END
                }
                left.addView(
                    TextView(this@MainActivity).apply {
                        text = Tokens.parseNumber(amount)?.let { Tokens.money(it) } ?: amount
                        textSize = 18f
                        setTextColor(Tokens.textPrimary)
                        setTypeface(Fonts.weight(this@MainActivity, Fonts.BLACK))
                        gravity = Gravity.END
                    },
                )
                // **الباقي على الفاتورة ظاهر على السطر**: فلتر «آجل» بيرجّع الفاتورة اللي عليها باقي،
                // فلازم الرقم اللي فاضل يبان — مش الإجمالي بس.
                if (remainingText.isNotBlank()) {
                    left.addView(
                        TextView(this@MainActivity).apply {
                            text = remainingText
                            textSize = 12f
                            setTextColor(Tokens.coralDark)
                            gravity = Gravity.END
                        },
                    )
                }
                // سطر تحت المبلغ: شيب النوع ملوّن + الرقم والتاريخ
                val metaRow = LinearLayout(this@MainActivity).apply {
                    orientation = LinearLayout.HORIZONTAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    gravity = Gravity.END
                }
                // النوع هو آخر جزء في السطر (بعد الرقم والتاريخ)
                val segs = meta.split(" · ").map { it.trim() }
                val known = setOf("بيع نقدي", "بيع آجل", "مشتريات", "مرتجع بيع", "مرتجع شراء")
                val typeName = segs.lastOrNull()?.takeIf { it in known } ?: ""
                val rest = if (typeName.isEmpty()) meta else segs.dropLast(1).joinToString(" · ")
                val chipColor = when {
                    typeName.contains("نقدي") -> Tokens.accentDark
                    typeName.contains("آجل") -> Tokens.coralDark
                    typeName.contains("مشتريات") -> Tokens.violetDark
                    typeName.contains("مرتجع") -> Tokens.mangoDark
                    else -> Tokens.textMuted
                }
                if (typeName.isNotEmpty()) {
                    // **النوع حباية** بلون وظيفته (نقدي تيل · آجل كورال · مشتريات بنفسجي)
                    metaRow.addView(
                        Tokens.pill(this@MainActivity, typeName, chipColor),
                        LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                            marginEnd = dp(6)
                        },
                    )
                }
                metaRow.addView(
                    TextView(this@MainActivity).apply {
                        text = " " + listOf(number, rest).filter { it.isNotBlank() }.joinToString(" · ")
                        textSize = 11f
                        setTextColor(Tokens.textMuted)
                    },
                )
                left.addView(metaRow)
                card.addView(left, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))

                val wrap = LinearLayout(this@MainActivity).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(dp(8), dp(3), dp(8), dp(3))
                    addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
                }
                return wrap
            }
        }
        list.adapter = adapter
        list.setOnItemClickListener { _, _, position, _ ->
            val id = ids.getOrNull(position) ?: return@setOnItemClickListener
            startActivity(Intent(this, InvoiceActivity::class.java).putExtra("id", id))
        }
        list.setOnScrollListener(object : android.widget.AbsListView.OnScrollListener {
            override fun onScrollStateChanged(view: android.widget.AbsListView?, state: Int) {}
            override fun onScroll(view: android.widget.AbsListView?, first: Int, visible: Int, total: Int) {
                if (!loading && !exhausted && first + visible >= total - 5) loadPage()
            }
        })

        // **الدوك + الزرار العايم**: الدوك ثابت تحت، والزرار العايم فوقه على الشمال.
        // محتوى الشاشة بياخد حشو تحت بمقاسهم عشان آخر سطر ما يتغطاش.
        val d = resources.displayMetrics.density
        val dockH = (62 * d).toInt()
        // **مساحة تحت القايمة**: الدوك + الزرار العايم + هامش — مفيش بلاطة ولا سطر فاتورة
        // بيتغطى بالزرار. الحشو على القايمة نفسها عشان يفضل جوه السكرول.
        root.setPadding(0, 0, 0, 0)

        val frame = android.widget.FrameLayout(this)
        frame.addView(root, android.widget.FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT,
        ))

        val fab = TextView(this).apply {
            text = "+"
            textSize = 26f
            gravity = Gravity.CENTER
            setTypeface(Fonts.weight(this@MainActivity, Fonts.BLACK))
            setTextColor(Tokens.surface)
            background = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.OVAL
                setColor(Tokens.accent)
                setStroke((2 * d).toInt(), Tokens.accentDark)
            }
            contentDescription = "فاتورة جديدة"
            setOnClickListener {
                startActivity(Intent(this@MainActivity, NewInvoiceActivity::class.java))
            }
        }
        val fabSize = (58 * d).toInt()
        frame.addView(fab, android.widget.FrameLayout.LayoutParams(fabSize, fabSize).apply {
            gravity = Gravity.BOTTOM or Gravity.END
            bottomMargin = dockH + (12 * d).toInt()
            marginEnd = (16 * d).toInt()
        })

        val dock = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_VERTICAL
            background = Tokens.plate(this@MainActivity, Tokens.surface, Tokens.border)
            setPadding((8 * d).toInt(), (6 * d).toInt(), (8 * d).toInt(), (6 * d).toInt())
        }
        // أربع خانات: الرمز فوق والكلمة تحته. الحالية بلون الأكسنت، والباقي باهت.
        // **أيقونة الشريط صورة** مش حرف: الحروف الهندسية (▣ ◫ ▤ ◔) بتطلع مربعات فاضية على
        // الأجهزة اللي خطها مالوش الشكل ده — زي ما حصل مع بلاطات العهدة والمخازن والشيكات.
        fun dockItem(iconRes: Int, label: String, here: Boolean, go: () -> Unit) {
            val item = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                setOnClickListener { if (!here) go() }
            }
            item.addView(android.widget.ImageView(this@MainActivity).apply {
                setImageResource(iconRes)
                setColorFilter(if (here) Tokens.accent else Tokens.textMuted)
                contentDescription = label
                layoutParams = LinearLayout.LayoutParams(
                    (22 * resources.displayMetrics.density).toInt(),
                    (22 * resources.displayMetrics.density).toInt(),
                )
            })
            item.addView(TextView(this@MainActivity).apply {
                text = label
                textSize = 10f
                gravity = Gravity.CENTER
                setTextColor(if (here) Tokens.accentDark else Tokens.textMuted)
                setTypeface(Fonts.weight(this@MainActivity, if (here) Fonts.BOLD else android.graphics.Typeface.NORMAL))
            })
            dock.addView(item, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        // **الشريط السفلي ٦ عناصر** (قرار مينا، ٢ يناير ٢٠٢٧) بترتيب القديم من اليمين للشمال:
        // الرئيسية · الفواتير · المخزون · الحسابات · التقارير · الإعدادات.
        // **كل عنصر بمفتاحه** (عيب ١٠١): الدوك كان بيفتح المخزون والحسابات والتقارير والإعدادات
        // لأي دور مهما كانت الصلاحيات مقفولة — يعني المفتاح كان بيتلف من تحت. وبيتعاد بناؤه بعد
        // فتح القاعدة (`rebuildTiles`) عشان التخصيص بالاسم يبان زي البلاطات.
        val buildDock = {
            dock.removeAllViews()
            dockItem(R.drawable.ic_home, "الرئيسية", true) {}
            // **«الفواتير» = قايمة الفواتير** اللي في الرئيسية نفسها (مفيش شاشة فواتير منفصلة) —
            // بنفتح الرئيسية وبعدين ننزل على القايمة، مش نفتح شاشة تانية.
            dockItem(R.drawable.ic_sale, "الفواتير", false) { scrollToInvoices() }
            if (StoreInfo.can(this, "stock")) {
                dockItem(R.drawable.ic_inventory, "المخزون", false) { startActivity(Intent(this@MainActivity, InventoryActivity::class.java)) }
            }
            if (StoreInfo.can(this, "reports") || StoreInfo.can(this, "customers")) {
                dockItem(R.drawable.ic_accounts, "الحسابات", false) { startActivity(Intent(this@MainActivity, AccountsActivity::class.java)) }
            }
            if (StoreInfo.can(this, "reports")) {
                dockItem(R.drawable.ic_reports, "التقارير", false) { startActivity(Intent(this@MainActivity, ReportsActivity::class.java)) }
            }
            if (StoreInfo.can(this, "settings")) {
                dockItem(R.drawable.ic_settings, "الإعدادات", false) { startActivity(Intent(this@MainActivity, SettingsActivity::class.java)) }
            }
        }
        dockBuilder = buildDock
        buildDock()
        frame.addView(dock, android.widget.FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dockH,
        ).apply { gravity = Gravity.BOTTOM })

        // **بانر الإعلان تحت الدوك** (قرار [Ads]): المحتوى + الدوك في عمود واحد بياخد باقي
        // الطول، والبانر تحته على طول — يعني الدوك مش بيتغطّى ولا بيتحرك. البانر هنا في المدفوعة
        // والمجانية زي بعض؛ اللي بيتقفل بالدفع هو إعلان التخطي بس.
        val slot = AdsBanner.slot(this, adsScreen)
        adSlot = slot
        if (slot == null) {
            setContentView(frame)
        } else {
            val column = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                addView(frame, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
                addView(slot)
            }
            setContentView(column)
            // الحاوية مخفية دلوقتي؛ الإعلان بيوصل (أو ما يجيش) في الخلفية.
            AdsBanner.fill(this, slot, adsScreen)
        }

        // **الفتح ما يقفلش التطبيق أبدًا**: الترقية بتحافظ على البيانات، ولو القاعدة تالفة
        // أو الفتح فشل بنعرض الخطأ وزرار إعادة محاولة — ممنوع أي مسح تلقائي.
        installCrashLog()
        openDatabase()

        search.addTextChangedListener(object : TextWatcher {
            private var last = 0L
            override fun afterTextChanged(s: Editable?) {
                val now = SystemClock.uptimeMillis()
                last = now
                search.postDelayed({
                    if (last == now) {
                        query = s?.toString()?.trim()?.ifEmpty { null }
                        resetList()
                    }
                }, 250)
            }
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
    }

    /**
     * **بلاطات الشاشة الرئيسية بعد ما القاعدة تجهز**: كل `StoreInfo.can` هنا بتقرا تخصيص
     * الصلاحيات من القاعدة — فلو المالك قفل «الشيكات» للمندوب البلاطة تختفي فعلًا.
     */
    private fun rebuildTiles() {
        // **الدوك بيمشي على نفس المفاتيح** — بيتعاد هنا بعد فتح القاعدة.
        dockBuilder?.invoke()
        val box = tilesBox ?: return
        box.removeAllViews()
        val barViews = ArrayList<View>()
        // **الاستيراد والتصدير والنسخ انتقلوا لشاشة الإعدادات** (قرار مينا، ٢ يناير ٢٠٢٧):
        // الرئيسية بقت للشغل اليومي، والبلاطات دي بقت جوّه الإعدادات بنفس الشكل.
        // **«فاتورة جديدة» اتشالت** (قرار مينا، ٢ يناير ٢٠٢٧): هي هي «فاتورة بيع» — والزرار
        // العايم بيفتح فاتورة جديدة برضه، فمفيش داعي لبلاطة تالتة بنفس الوظيفة.
        // **أنواع الفواتير**: ٦ بلاطات (شراء · بيع · بيع سريع · عرض سعر · مرتجع شراء · مرتجع بيع).
        if (StoreInfo.can(this, "purchase_invoices")) barViews.add(actionTile("فاتورة شراء", R.drawable.ic_purchase, Tokens.purchase, Tokens.violetDark) {
            startActivity(Intent(this, NewInvoiceActivity::class.java).putExtra("type", "purchase"))
        })
        if (StoreInfo.can(this, "invoice_create")) barViews.add(actionTile("فاتورة بيع", R.drawable.ic_sale, Tokens.docOrder, Tokens.docOrderDark) {
            startActivity(Intent(this, NewInvoiceActivity::class.java).putExtra("type", "cash_sale"))
        })
        // **بيع سريع**: نقدي + منتقي الصنف بيفتح لوحده — أسرع طريق لفاتورة.
        if (StoreInfo.can(this, "invoice_create")) barViews.add(actionTile("بيع سريع", R.drawable.ic_bolt, Tokens.warning, Tokens.mangoDark) {
            startActivity(
                Intent(this, NewInvoiceActivity::class.java)
                    .putExtra("type", "cash_sale")
                    .putExtra("quick", true),
            )
        })
        // **عرض سعر**: مستند عرض سعر (`NewDocumentActivity`) — **مش فاتورة**، فمش بيمس مخزون
        // ولا رصيد ولا أرباح. الحساب كله في مسار المستندات، مش مسار الفواتير.
        // **البوابة على البلاطة** (عيب ٤٠): قايمة العروض نفسها متبوّبة بـ`price_lists`، فبلاطة
        // تعمل مستند ما يقدرش صاحبه يفتحه = مستند بيضيع. نفس مفتاح الشاشة بالحرف.
        if (StoreInfo.can(this, "price_lists")) barViews.add(actionTile("عرض سعر", R.drawable.ic_quote, Tokens.docQuote, Tokens.docQuoteDark) {
            startActivity(Intent(this, NewDocumentActivity::class.java).putExtra("kind", DocKind.QUOTE.table))
        })
        // **مرتجع شراء**: نفس شاشة الفاتورة على نوع «مرتجع شراء» — بيرجّع للمورد ويخصم من المخزون
        // بنفس منطق المستند الأصلي (مفيش حساب جديد هنا).
        if (StoreInfo.can(this, "purchase_returns")) barViews.add(actionTile("مرتجع شراء", R.drawable.ic_return_in, Tokens.negative, Tokens.coralDark) {
            startActivity(Intent(this, NewInvoiceActivity::class.java).putExtra("type", "purchase_return"))
        })
        // **مرتجع بيع**: نفس شاشة الفاتورة على نوع «مرتجع بيع» — بيرجّع من العميل ويرجّع للمخزون
        // بنفس منطق المستند الأصلي (نصيب الخصم والضريبة بيتحسب في المسار الموجود).
        if (StoreInfo.can(this, "sale_returns")) barViews.add(actionTile("مرتجع بيع", R.drawable.ic_return_out, Tokens.purchase, Tokens.violetDark) {
            startActivity(Intent(this, NewInvoiceActivity::class.java).putExtra("type", "sale_return"))
        })
        // **الآلة الحاسبة مكانها في شاشة الفاتورة جنب الملاحظة** (قرار مينا، ١ يناير ٢٠٢٧) —
        // البلاطة اتشالت من الرئيسية.
        if (StoreInfo.can(this, "collections")) barViews.add(actionTile("السندات", R.drawable.ic_vouchers, Tokens.positive, Tokens.greenDark) {
            startActivity(Intent(this, VouchersActivity::class.java))
        })
        if (StoreInfo.can(this, "stock")) barViews.add(actionTile("المخزون", R.drawable.ic_inventory, Tokens.warning, Tokens.mangoDark) {
            startActivity(Intent(this, InventoryActivity::class.java))
        })
        if (StoreInfo.can(this, "orders")) {
            barViews.add(actionTile("الطلبيات", R.drawable.ic_orders, Tokens.docOrder, Tokens.docOrderDark) {
                startActivity(Intent(this, DocumentsActivity::class.java).putExtra("kind", DocKind.ORDER.table))
            })
        }
        if (StoreInfo.can(this, "price_lists")) {
            barViews.add(actionTile("عروض الأسعار", R.drawable.ic_quote_list, Tokens.docQuote, Tokens.docQuoteDark) {
                startActivity(Intent(this, DocumentsActivity::class.java).putExtra("kind", DocKind.QUOTE.table))
            })
        }
        if (StoreInfo.can(this, "cheques")) {
            barViews.add(actionTile("الشيكات", R.drawable.ic_cheque, Tokens.negative, Tokens.coralDark) {
                startActivity(Intent(this, ChequesActivity::class.java))
            })
        }
        if (StoreInfo.can(this, "stock")) {
            if (StoreInfo.can(this, "warehouses")) barViews.add(actionTile("المخازن", R.drawable.ic_warehouse, Tokens.warning, Tokens.mangoDark) {
                startActivity(Intent(this, WarehousesActivity::class.java))
            })
            if (StoreInfo.can(this, "cashbox")) barViews.add(actionTile("العهدة", R.drawable.ic_custody, Tokens.purchase, Tokens.violetDark) {
                startActivity(Intent(this, CustodyActivity::class.java))
            })
        }
        if (StoreInfo.can(this, "visits")) {
            barViews.add(actionTile("الزيارات", R.drawable.ic_visits, Tokens.info, Tokens.skyDark) {
                startActivity(Intent(this, VisitsActivity::class.java))
            })
        }
        if (StoreInfo.can(this, "reports") || StoreInfo.can(this, "customers")) {
            barViews.add(actionTile("الحسابات", R.drawable.ic_accounts, Tokens.purchase, Tokens.violetDark) {
                startActivity(Intent(this, AccountsActivity::class.java))
            })
            barViews.add(actionTile("التقارير", R.drawable.ic_reports, Tokens.navy1, Tokens.navy2) {
                startActivity(Intent(this, ReportsActivity::class.java))
            })
        }
        // **سجل النشاط انتقل لشاشة الإعدادات** (قرار مينا، ٢ يناير ٢٠٢٧): بلاطة جوّه شبكة
        // الإعدادات، مش على الرئيسية — الرئيسية للشغل اليومي.
        // **بلاطة واحدة للحسابات** (قرار مينا، ٢ يناير ٢٠٢٧): العملاء والموردين جوّاها
        // بتبديل النوع — مش بلاطتين على الرئيسية. «الحسابات» فوق بتفتح نفس الشاشة.
        // **الأصناف**: كتالوج (كود · اسم · وحدة · قسم) — مش المخزون.
        if (StoreInfo.can(this, "products")) barViews.add(actionTile("الأصناف", R.drawable.ic_items, Tokens.warning, Tokens.mangoDark) {
            startActivity(Intent(this, ItemsCatalogActivity::class.java))
        })
        // **بحث الأصناف**: نفس الشاشة بالظبط، بس المؤشر جوه الخانة والكيبورد مفتوح.
        if (StoreInfo.can(this, "products")) barViews.add(actionTile("بحث الأصناف", R.drawable.ic_scan_camera, Tokens.info, Tokens.skyDark) {
            startActivity(Intent(this, ItemsCatalogActivity::class.java).putExtra("search", true))
        })
        // **حركة الصنف**: نفس كارت الصنف، بس بيبدأ بمنتقي صنف.
        if (StoreInfo.can(this, "products")) barViews.add(actionTile("حركة الصنف", R.drawable.ic_activity, Tokens.purchase, Tokens.violetDark) {
            startActivity(Intent(this, ItemActivity::class.java))
        })
        // **المصروفات**: شاشة المصروفات الموجودة.
        if (StoreInfo.can(this, "expenses")) barViews.add(actionTile("المصروفات", R.drawable.ic_expense, Tokens.negative, Tokens.coralDark) {
            startActivity(Intent(this, ExpensesActivity::class.java))
        })
        // **زيارات اليوم**: نفس شاشة الزيارات بفلتر «النهاردة» (today=true).
        if (StoreInfo.can(this, "visits")) {
            // **«زيارات اليوم» اتشالت** (٢ يناير ٢٠٢٧): شاشة «الزيارات» نفسها فيها فلتر
            // باليوم/الأسبوع/الشهر، فالبلاطة التانية كانت تكرار لنفس الشاشة.
        }
        if (StoreInfo.can(this, "settings")) {
            barViews.add(actionTile("الإعدادات", R.drawable.ic_settings, Tokens.accentDark, Tokens.navy1) {
                startActivity(Intent(this, SettingsActivity::class.java))
            })
        }
        var i = 0
        while (i < barViews.size) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
            }
            val last = minOf(i + 3, barViews.size)
            for (j in i until last) {
                // **ارتفاع ثابت لكل بلاطة**: كل البلاطات بنفس المقاس على أي شاشة، ومفيش
                // سطر بيتقاس بالمساحة الفاضلة فيطلع «pill» من غير نص.
                val lp = LinearLayout.LayoutParams(0, dp(TILE_HEIGHT_DP), 1f)
                lp.setMargins(dp(4), dp(4), dp(4), dp(4))
                row.addView(barViews[j], lp)
            }
            // **السطر الناقص بيتكمّل بفراغات**: بلاطة واحدة في سطر بتتمدد بعرض الشاشة وتكسر
            // قاعدة «كل البلاطات بنفس المقاس» — الفراغ بياخد نفس الوزن بدلها.
            for (k in (last - i) until 3) {
                val lp = LinearLayout.LayoutParams(0, dp(TILE_HEIGHT_DP), 1f)
                lp.setMargins(dp(4), dp(4), dp(4), dp(4))
                row.addView(View(this), lp)
            }
            box.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            i += 3
        }
    }

    /** الفلتر المحفوظ من آخر مرة — من غير ما الشاشة تفتح على «كل حاجة» كل مرة. */
    private fun restoreFilter() {
        try {
            filter = BackupStore.InvoiceFilter.fromJson(db.setting("filter:invoices"))
            filterPartyName = filter.partyId?.let { runCatching { db.partyById(it)?.name }.getOrNull() }
        } catch (ignored: Throwable) {
        }
    }

    private fun persistFilter() {
        try {
            db.setSetting("filter:invoices", filter.toJson())
        } catch (ignored: Throwable) {
        }
    }

    private fun updateFilterLabel() {
        val parts = ArrayList<String>()
        when (filter.status) {
            "paid" -> parts.add("مدفوع")
            "credit" -> parts.add("آجل")
            "overdue" -> parts.add("متأخر")
        }
        if (filter.types.size == 1) parts.add(typeLabel(filter.types[0]))
        if (!filter.fromDay.isNullOrBlank() || !filter.toDay.isNullOrBlank()) {
            parts.add(
                (filter.fromDay?.let { dateText(it) } ?: "البداية") + " إلى " +
                    (filter.toDay?.let { dateText(it) } ?: "النهاردة")
            )
        }
        filter.partyId?.let { parts.add("طرف: " + (filterPartyName ?: "…")) }
        when (filter.partyKind) {
            "customer" -> parts.add("عملاء")
            "supplier" -> parts.add("موردين")
        }
        filter.payMethod?.let { parts.add("دفع: " + it) }
        if (filter.returnsOverSale) parts.add("مرتجعات بزيادة")
        when (filter.sort) {
            "date_asc" -> parts.add("الأقدم أولًا")
            "amount_desc" -> parts.add("المبلغ الأكبر")
            "amount_asc" -> parts.add("المبلغ الأصغر")
            "name_asc" -> parts.add("الاسم من الألف للياء")
            "number_desc" -> parts.add("الرقم تنازلي")
        }
        filterButton?.text = if (parts.isEmpty()) "فلتر" else "فلتر: " + parts.joinToString(" · ")
    }

    /** **مدى تاريخ حر**: يوم البداية وبعده يوم النهاية، بتوقيت القاهرة. */
    private fun pickDateRange() {
        val cairo = java.time.ZoneId.of("Africa/Cairo")
        val now = java.time.LocalDate.now(cairo)
        android.app.DatePickerDialog(this, { _, y1, m1, d1 ->
            val from = java.time.LocalDate.of(y1, m1 + 1, d1).toString()
            android.app.DatePickerDialog(this, { _, y2, m2, d2 ->
                val to = java.time.LocalDate.of(y2, m2 + 1, d2).toString()
                // **«من» بعد «إلى» بيتظبطوا لوحدهم** — ما ينفعش المستخدم يطلع بقايمة فاضية
                // وهو مش فاهم ليه.
                val (lo, hi) = if (from <= to) from to to else to to from
                // **أي مدى تاريخ يمسح «متأخر»**: overdueDay كان بيتجمع مع المدى فالقايمة تطلع فاضية.
                filter = filter.copy(fromDay = lo, toDay = hi, overdueDay = null)
                updateFilterLabel()
                persistFilter()
                resetList()
            }, now.year, now.monthValue - 1, now.dayOfMonth).apply { setTitle("إلى يوم") }.show()
        }, now.year, now.monthValue - 1, now.dayOfMonth).apply { setTitle("من يوم") }.show()
    }

    /** «قبل ٧ أيام» بصيغة `cairo_day` — نفس صيغة العمود في القاعدة. */
    private fun daysAgo(days: Long): String =
        java.time.LocalDate.now(java.time.ZoneId.of("Africa/Cairo")).minusDays(days).toString()

    /** أول الشهر اللي فات (monthsBack = 1) أو الشهر الحالي (0). */
    private fun monthStart(monthsBack: Long): String =
        java.time.LocalDate.now(java.time.ZoneId.of("Africa/Cairo")).withDayOfMonth(1).minusMonths(monthsBack).toString()

    /** آخر يوم في الشهر اللي فات. */
    private fun monthEnd(monthsBack: Long): String =
        java.time.LocalDate.now(java.time.ZoneId.of("Africa/Cairo"))
            .withDayOfMonth(1).minusMonths(monthsBack - 1).minusDays(1).toString()

    /**
     * **فلتر الطرف جوه قايمة الفواتير**: بحث بالاسم أو التليفون، والاختيار بيتفلتر بالـ`party_id`
     * المفهرس (`i_inv_party_day`) — مش تحميل الأطراف ولا تحميل الفواتير وفلترتها في الكود.
     */
    private fun pickFilterParty() {
        val input = Tokens.field(this).apply { hint = "ابحث بالاسم أو التليفون" }
        val rows = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(rows) }
        lateinit var dlg: android.app.AlertDialog
        var last = 0L
        fun fill(q: String?) {
            rows.removeAllViews()
            // الطرف ممكن يكون عميل أو مورد، والفواتير فيها الاتنين — فبندور في النوعين ونجمع.
            val found = (db.partiesPage(0, 12, "customer", q) + db.partiesPage(0, 12, "supplier", q))
                .distinctBy { it.id }
                .sortedBy { it.name }
                .take(20)
            if (found.isEmpty()) {
                rows.addView(TextView(this).apply {
                    text = "مفيش طرف بالاسم ده"
                    textSize = 13f
                    setTextColor(Tokens.textFaint)
                    setPadding(24, 24, 24, 24)
                })
            }
            for (p in found) {
                rows.addView(Tokens.action(this, "").apply {
                    text = p.name + " — " + Paper.money(p.balance)
                    textSize = 13f
                    setOnClickListener {
                        filter = filter.copy(partyId = p.id)
                        filterPartyName = p.name
                        dlg.dismiss()
                        updateFilterLabel()
                        persistFilter()
                        resetList()
                    }
                })
            }
        }
        input.addTextChangedListener(object : TextWatcher {
            override fun afterTextChanged(s: Editable?) {
                val now = SystemClock.uptimeMillis()
                last = now
                input.postDelayed({ if (last == now) fill(s?.toString()) }, 250)
            }
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(input)
            addView(scroll)
        }
        fill(input.text.toString())
        dlg = Tokens.dialog(this).setTitle("اختر الطرف").setView(box).setNegativeButton("إلغاء", null).show()
    }

    /**
     * **طريقة الدفع**: نفس قايمة السندات بالحرف، عشان الفلتر يطابق اللي محفوظ على المستند.
     * الاختيار بيتفلتر بعمود `pay_method` المفهرس — مش `LIKE` على JSON.
     */
    private fun pickPayMethod() {
        val methods = arrayOf("الكل", "نقدي", "إنستاباي", "محفظة", "تحويل", "شيك")
        Tokens.dialog(this).setTitle("طريقة الدفع").setItems(methods) { _, which ->
            filter = filter.copy(payMethod = if (which == 0) null else methods[which])
            updateFilterLabel()
            persistFilter()
            resetList()
        }.show()
    }

    private fun openFilterDialog() {
        // كل عنصر: العنوان + الدالة. الدالة بترجع true لو الفلتر اتغيّر ومحتاج تحديث القايمة،
        // وfalse لو العنصر فتح شاشة تانية (منتقي تاريخ/طرف) وهي اللي هتحدّث.
        val items = ArrayList<Pair<String, () -> Boolean>>()
        fun add(label: String, action: () -> Boolean) {
            items.add(label to action)
        }

        add("كل الفواتير") { filter = BackupStore.InvoiceFilter(); filterPartyName = null; true }
        add("مدفوع") { filter = filter.copy(status = "paid"); true }
        add("آجل") { filter = filter.copy(status = "credit"); true }
        add("متأخر") { filter = filter.copy(status = "overdue", overdueDay = daysAgo(30)); true }
        add("بيع آجل") { filter = filter.copy(types = listOf("credit_sale")); true }
        add("بيع نقدي") { filter = filter.copy(types = listOf("cash_sale")); true }
        add("مرتجع بيع") { filter = filter.copy(types = listOf("sale_return")); true }
        add("شراء") { filter = filter.copy(types = listOf("purchase")); true }
        add("مرتجع شراء") { filter = filter.copy(types = listOf("purchase_return")); true }
        add(if (filter.partyId == null) "الطرف…" else "الطرف: " + (filterPartyName ?: "…")) {
            pickFilterParty()
            false
        }
        add("مسح الطرف") {
            filter = filter.copy(partyId = null)
            filterPartyName = null
            true
        }
        add(
            when (filter.partyKind) {
                "customer" -> "طرف: عملاء"
                "supplier" -> "طرف: موردين"
                else -> "نوع الطرف: الكل"
            }
        ) {
            filter = filter.copy(
                partyKind = when (filter.partyKind) {
                    null -> "customer"
                    "customer" -> "supplier"
                    else -> null
                }
            )
            true
        }
        add(if (filter.payMethod == null) "طريقة الدفع…" else "الدفع: " + filter.payMethod) {
            pickPayMethod()
            false
        }
        add(if (filter.returnsOverSale) "✓ مرتجعات بزيادة عن المباع" else "مرتجعات بزيادة عن المباع") {
            filter = filter.copy(returnsOverSale = !filter.returnsOverSale)
            true
        }
        add("الأحدث أولًا") { filter = filter.copy(sort = "date_desc"); true }
        add("الأقدم أولًا") { filter = filter.copy(sort = "date_asc"); true }
        add("المبلغ الأكبر أولًا") { filter = filter.copy(sort = "amount_desc"); true }
        add("المبلغ الأصغر أولًا") { filter = filter.copy(sort = "amount_asc"); true }
        add("الرقم تنازلي") { filter = filter.copy(sort = "number_desc"); true }
        add("الرقم تصاعدي") { filter = filter.copy(sort = "number_asc"); true }
        add("الاسم من الألف للياء") { filter = filter.copy(sort = "name_asc"); true }
        add("آخر ٧ أيام") { filter = filter.copy(fromDay = daysAgo(7), toDay = null, overdueDay = null); true }
        add("آخر ٣٠ يوم") { filter = filter.copy(fromDay = daysAgo(30), toDay = null, overdueDay = null); true }
        add("الشهر الحالي") { filter = filter.copy(fromDay = monthStart(0), toDay = null, overdueDay = null); true }
        add("الشهر اللي فات") { filter = filter.copy(fromDay = monthStart(1), toDay = monthEnd(1), overdueDay = null); true }
        add("مسح التاريخ") { filter = filter.copy(fromDay = null, toDay = null, overdueDay = null); true }
        add("تاريخ مخصص…") {
            pickDateRange()
            false
        }
        add("مسح الفلتر") {
            filter = BackupStore.InvoiceFilter()
            filterPartyName = null
            true
        }

        Tokens.dialog(this).setItems(items.map { it.first }.toTypedArray()) { _, which ->
            if (items[which].second()) {
                updateFilterLabel()
                persistFilter()
                resetList()
            }
        }.show()
    }

    /**
     * **«الفواتير» في الشريط السفلي** (٢ يناير ٢٠٢٧): مفيش شاشة فواتير منفصلة — القايمة هي
     * نفسها في الرئيسية تحت الجريد. الزرار بينزل عليها مباشرة (الصف ١، لأن الصف ٠ هو الهيدر).
     */
    private fun scrollToInvoices() {
        if (::list.isInitialized) {
            list.setSelection(1)
        } else {
            pendingScrollToInvoices = true
        }
    }

    override fun onNewIntent(intent: android.content.Intent?) {
        super.onNewIntent(intent)
        if (intent?.getBooleanExtra("scrollToInvoices", false) == true) scrollToInvoices()
    }

    private fun openDatabase() {
        retryButton?.visibility = View.GONE
        resetButton?.visibility = View.GONE
        stats.setTextColor(Tokens.textFaint)
        stats.text = "بجهّز بياناتك…"
        // **السطر بيتابع مرحلة الترقية** (ob-116): الترقية على ٣٠٠ ألف مستند بتاخد ~٣٤ ثانية،
        // والشاشة كانت بتفضل فاضية — المستخدم يفتكر البرنامج واقف.
        val progressTick = object : Runnable {
            override fun run() {
                val stage = MigrationProgress.message
                if (stage != null) {
                    stats.text = stage
                    stats.postDelayed(this, 300)
                }
            }
        }
        stats.postDelayed(progressTick, 300)
        Thread {
            val openStart = SystemClock.uptimeMillis()
            try {
                val opened = AndroidDb.get(this)
                val c = opened.countInvoices()
                dbOpenMs = SystemClock.uptimeMillis() - openStart
                runOnUiThread {
                    db = opened
                    count = c
                    // **البلاطات تتحدث بعد ما القاعدة تفتح**: الصلاحيات المخصصة بتتقري منها.
                    rebuildTiles()
                    // **الفلتر المحفوظ يرجع قبل أول صفحة**، وإلا القايمة تفتح على «كل حاجة» وترجع تتفلتر.
                    restoreFilter()
                    updateFilterLabel()
                    loadPage()
                    if (count == 0) {
                        stats.text = "مفيش بيانات — «استورد نسخة» أول زرار في الشريط اللي فوق، جيب ملف .json.gz"
                        // **صفر مش شرطة**: الشرطة بتتقرا «مش محسوب»، والصفر هو الحقيقة.
                        fillCards(BackupStore.HomeCards(0.0, 0.0, 0.0, 0.0, 0.0))
                    } else {
                        val check = db.importCheckLine() ?: ""
                        stats.text = if (check.isEmpty()) "فواتير: $count" else "فواتير: $count · $check"
                        // **الأربعة من مصدر واحد** (`db.homeCards`): البيع بتعريف التقارير،
                        // والأرصدة بنفس `SUM(balance)` اللي شاشة الحسابات بتعرضه.
                        try {
                            val anchor = java.time.LocalDate.now(BackupStore.CAIRO).toString()
                            val month = Period.month(anchor)
                            fillCards(db.homeCards(anchor, month.from, month.to))
                        } catch (e: Throwable) {
                            fillCards(null)
                        }
                    }
                }
            } catch (e: Throwable) {
                val err = describe(e)
                runOnUiThread {
                    stats.text = "مشكلة في القاعدة: $err — بياناتك زي ما هي. دوس «إعادة المحاولة»."
                    stats.setTextColor(Tokens.negative)
                    retryButton?.visibility = View.VISIBLE
                    resetButton?.visibility = View.VISIBLE
                }
            }
        }.start()
    }

    /** مسح مدمر بقرار صريح من المستخدم: بنأكد الأول، وبعدين بناخد نسخة احتياطية قبل الحذف. */
    private fun confirmReset() {
        android.app.AlertDialog.Builder(this)
            .setTitle("قاعدة جديدة")
            .setMessage("هناخد نسخة احتياطية من القاعدة الحالية الأول، وبعدين نبدأ قاعدة جديدة. تحب نكمل؟")
            .setPositiveButton("امسح وابدأ") { _, _ -> resetAndOpen() }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    private fun resetAndOpen() {
        retryButton?.visibility = View.GONE
        resetButton?.visibility = View.GONE
        stats.setTextColor(Tokens.textFaint)
        stats.text = "بياخد نسخة احتياطية…"
        Thread {
            try {
                AndroidDb.reset(this)
                // **قاعدة جديدة = مفيش أعضاء** (٢ يناير ٢٠٢٧): ربط الجهاز بعضو مش في القاعدة
                // الجديدة كان هيقفل البرنامج بلا مخرج بعد المسح.
                StoreInfo.clearDeviceMemberId(this)
                runOnUiThread { openDatabase() }
            } catch (e: Throwable) {
                val err = describe(e)
                runOnUiThread {
                    stats.text = "المسح اتوقف: $err — القاعدة زي ما هي."
                    stats.setTextColor(Tokens.negative)
                    retryButton?.visibility = View.VISIBLE
                    resetButton?.visibility = View.VISIBLE
                }
            }
        }.start()
    }

    private fun describe(e: Throwable): String =
        (e.javaClass.simpleName + ": " + (e.message ?: "")).take(300)

    /** سجل آخر انهيار — يظهر على الشاشة في الفتحة اللي بعدها، ويتقرا كله من غير ما يتصل بحد. */
    private fun installCrashLog() {
        // **معالج واحد وبيسلّم للمعالج اللي قبله**: سجل الأخطاء الكامل (`CrashLog.install`)
        // بيسجّل آخر ٢٠ خطأ، واحنا بنحتفظ بآخر انهيار للشاشة — الاتنين لازم يشتغلوا مع بعض.
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { t, e ->
            try {
                try {
                    File(filesDir, "last-crash.txt").writeText(
                        e.javaClass.name + ": " + (e.message ?: "") + "\n" + e.stackTrace.joinToString("\n")
                    )
                } catch (ignored: Throwable) {
                }
            } finally {
                if (previous != null) previous.uncaughtException(t, e) else throw e
            }
        }
        try {
            val f = File(filesDir, "last-crash.txt")
            if (f.exists()) {
                stats.text = "آخر مرة التطبيق وقع: " + f.readText().take(400)
                stats.setTextColor(Tokens.negative)
            }
        } catch (ignored: Throwable) {}
    }

    private var firstResume = true
    private var pendingReload = false

    /**
     * **أول ما ترجع للقايمة، الصفحة الأولى بتتحمّل من جديد**: الفاتورة الجديدة هي أحدث صف،
     * وفوق اللي متحمّل — من غير كده المستخدم يحفظ مستند وما يلاقيهوش.
     */
    override fun onResume() {
        // آخر لحظة نشاط — أساس «القفل بعد مدة».
        PinStore.touch(this)
        super.onResume()
        // **البوابة كل مرة الشاشة ترجع للمقدمة** (عيب ٤٣، ٢ يناير ٢٠٢٧): النداء في `onCreate` لوحده
        // معناه إن جهاز مفتوح بيفضل يبيع ويطبع بعد ما العضو يتقفل.
        if (MemberGate.closed(this)) return
        StoreInfo.setLastScreen(this, "main")
        if (firstResume) {
            firstResume = false
            return
        }
        try {
            // **الصلاحيات ممكن تكون اتغيّرت من الإعدادات** — البلاطات تتحدث مع الرجوع.
            rebuildTiles()
            if (loading) pendingReload = true else resetList()
        } catch (ignored: Throwable) {
        }
    }

    private var generation = 0

    private fun resetList() {
        // **جيل جديد**: نتيجة تحميل قديم راجعة بعد تغيير البحث أو الفلتر بتتشال، مش تتضاف فوق الجديد.
        generation++
        items.clear(); ids.clear(); adapter.notifyDataSetChanged()
        offset = 0; exhausted = false; loading = false
        loadPage()
    }

    private fun loadPage() {
        if (!::db.isInitialized) return
        if (loading || exhausted) return
        loading = true
        val q = query
        val gen = generation
        val start = SystemClock.uptimeMillis()
        Thread {
            val page = try {
                db.pageInvoicesFiltered(offset, pageSize, filter.copy(query = q))
            } catch (e: Exception) {
                emptyList<BackupStore.InvoiceRow>()
            }
            // **الباقي على كل فاتورة في الصفحة** — نفس عمود `remaining` اللي الفلتر وكارت الطرف بيقروا منه.
            val remainingById: Map<String, Double> = try {
                if (page.isEmpty()) emptyMap() else {
                    val marks = page.joinToString(",") { "?" }
                    db.sql.query(
                        "SELECT id, COALESCE(remaining,0) FROM invoices WHERE id IN ($marks)",
                        page.map { it.id },
                    ).associate {
                        (it[0] as? String ?: "") to ((it[1] as? Number)?.toDouble() ?: 0.0)
                    }
                }
            } catch (e: Throwable) {
                emptyMap()
            }
            val ms = SystemClock.uptimeMillis() - start
            runOnUiThread {
                if (gen != generation) return@runOnUiThread
                for (r in page) {
                    // الإجمالي هو إجمالي الفاتورة نفسه. والبنود بتظهر كتحذير لو ناقصة أو مختلفة،
                    // مش كرقم بديل.
                    // **«بدون بنود» مش بتتعرض على كل سطر**: ٧٢٣٦ فاتورة كده في ملفه، والسطر
                    // العادي لازم يبقى نضيف. بننبّه بس لما البنود تفرق عن الإجمالي بفرق يستاهل.
                    val flag = if (r.linesCount > 0 && Math.abs(r.linesSum - r.total) > 0.5) {
                        " · ⚠ البنود ${Tokens.money(r.linesSum)}"
                    } else ""
                    val rem = remainingById[r.id] ?: 0.0
                    val remText = if (rem > 0.004) "باقي " + Tokens.money(rem) else ""
                    items.add("${if (r.number.isBlank()) "بدون رقم" else Tokens.ltr(r.number)} · ${r.partyName}\u0001${Tokens.money(r.total)} · ${dateText(r.createdAt)} · ${typeLabel(r.type)}$flag\u0001$remText")
                    ids.add(r.id)
                }
                adapter.notifyDataSetChanged()
                offset += page.size
                if (page.size < pageSize) exhausted = true
                loading = false
                // **تحميل صامت للبعد كده** (١ يناير ٢٠٢٧): أول ما الصفحة تترسم، بنجيب اللي بعدها
                // في الخلفية من غير ما المستخدم يعمل سكرول. بحد أقصى ٣ صفحات (~١٥٠ صف) —
                // الباقي بيتحمّل مع السكرول زي ما كان، فمفيش تحميل للجدول كله في الرام.
                if (!exhausted && offset < pageSize * 3) loadPage()
                if (pendingReload) {
                    pendingReload = false
                    resetList()
                    return@runOnUiThread
                }
                if (pendingScrollToInvoices) {
                    pendingScrollToInvoices = false
                    list.setSelection(1)
                }
                if (firstPageMs < 0) firstPageMs = SystemClock.uptimeMillis() - t0
                // **كل تحميل بيحدّث العدّاد** — مش أول مرة بس (عيب ١١٠).
                showStats(ms, page.size)
                // **الرسالة بتظهر وتختفي من العدّاد** (٢ يناير ٢٠٢٧): القايمة عندها هيدر فمش
                // بتعتمد على `emptyView`. الجريد فوقها دايمًا — فاضي أو مليان.
                if (items.isEmpty()) {
                    val filtered = q != null || filter != BackupStore.InvoiceFilter()
                    empty.text = if (count == 0) "مفيش فواتير لسه — «استورد نسخة» أول زرار فوق" else if (filtered) "مفيش نتايج للفلتر أو البحث ده" else "مفيش فواتير"
                    empty.visibility = View.VISIBLE
                } else {
                    empty.visibility = View.GONE
                }
            }
        }.start()
    }

    /**
     * **الشاشة الأولى بتقول حالته بس، مش قياسات**: الأرقام اللي زي «رام ١٣٩» بتتقرا كأن التطبيق
     * بايظ، ومكانها شاشة التشخيص في الإعدادات. هنا: عدد الفواتير، وسطر المطابقة.
     */
    /**
     * **سطر PSS في اللوج بعد ما الشاشة تستقر**: الرقم اللي بيحكم على حد الـ٥٠ ميجا بيتكتب مرة
     * واحدة، عشان يبقى موجود حتى لو مفتحش شاشة التشخيص.
     */
    private fun logPssOnce() {
        if (pssLogged) return
        pssLogged = true
        try {
            val mem = android.os.Debug.MemoryInfo()
            android.os.Debug.getMemoryInfo(mem)
            val pssMb = mem.totalPss / 1024.0
            val line = "PSS_MB=" + String.format(java.util.Locale.US, "%.1f", pssMb) +
                " heapUsedMb=" + ((Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory()) / (1024 * 1024)) +
                " invoices=" + count
            android.util.Log.i("Almandoub", line)
            java.io.File(filesDir, "startup-memory.txt").writeText(line + "\n")
        } catch (e: Throwable) {
            android.util.Log.w("Almandoub", "pss log failed: ${e.message}")
        }
    }

    private fun showStats(pageMs: Long, pageRows: Int) {
        logPssOnce()
        val check = db.importCheckLine() ?: ""
        // **العدّاد بنفس الفلتر والبحث** (عيب ١١٠): `count` هو **كل** الفواتير، والفلتر كان
        // بيغيّر القايمة تحته بس — رقم ثابت فوق قايمة متفلترة أسوأ من مفيش رقم.
        val shown = try {
            db.countInvoicesFiltered(if (query == null) filter else filter.copy(query = query))
        } catch (e: Throwable) {
            -1
        }
        val n = if (shown >= 0) shown else count
        stats.text = if (check.isEmpty()) "فواتير: $n" else "فواتير: $n · $check"
    }

    private fun typeLabel(t: String): String = when (t) {
        "cash_sale" -> "بيع نقدي"
        "credit_sale" -> "بيع آجل"
        "purchase" -> "مشتريات"
        "sale_return" -> "مرتجع بيع"
        "purchase_return" -> "مرتجع شراء"
        else -> t
    }

    private fun createBackup() {
        // يوم القاهرة مش منطقة الجهاز — ob-112.
        val name = "sales-backup-" + CairoTime.fileNameStamp() + ".json.gz"
        val i = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/gzip"
            putExtra(Intent.EXTRA_TITLE, name)
        }
        startActivityForResult(i, 43)
    }

    private fun exportTo(uri: android.net.Uri) {
        stats.text = "بيصدّر…"
        Thread {
            try {
                // **النسخة بتتشفّر الأول** (١ يناير ٢٠٢٧): المسار ده كان بيكتب gzip خام فيه كل
                // العملاء والأرصدة على درايف/واتساب. دلوقتي بيمر على نفس `BackupWriter` المشفّر.
                val written = BackupExport.toUri(this, db, uri)
                val mb = String.format(java.util.Locale.US, "%.1f", written.bytes / 1024.0 / 1024.0)
                runOnUiThread { stats.text = "النسخة اتكتبت — $mb ميجا مشفّرة" }
            } catch (e: Throwable) {
                // **أثر في اللوج** (٢ يناير ٢٠٢٧): رسالة «جرّب تاني» من غير أثر بتخلي أي بلاغ أعمى.
                android.util.Log.e("AlMandoub", "التصدير فشل", e)
                CrashLog.record(this, "error", "التصدير فشل: " + e.message, e.stackTraceToString())
                runOnUiThread { stats.text = "التصدير فشل — جرّب تاني، ولو فضل يفشل كلّم الدعم." }
            }
        }.start()
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    /** شيب صغير جوه بلاطة البطل: خلفية شفافة، حافة بلون، نص أبيض. */
    /**
     * **كارت رقم من الأربعة** (٢ يناير ٢٠٢٧): حد علوي ملوّن، عنوان صغير فوق، الرقم كبير في النص،
     * وشيب تحت. بيرجّع (الكارت، نص الرقم، سطر الملاحظة تحت الرقم).
     *
     * الملاحظة بتظهر بس لما يكون فيه رقم يستاهل يتقال (زي «بعد خصم أرصدة دائنة») — مش سطر فاضي.
     */
    private fun statCard(
        title: String,
        color: Int,
        chipLabel: String?,
        onClick: (() -> Unit)? = null,
    ): Triple<LinearLayout, TextView, TextView> {
        val d = resources.displayMetrics.density
        fun px(v: Int) = (v * d).toInt()
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            background = Tokens.plate(this@MainActivity, Tokens.surface, Tokens.border)
            if (onClick != null) {
                isClickable = true
                isFocusable = true
                setOnClickListener { onClick() }
            }
        }
        // **الحد العلوي الملوّن**: شريط رفيع فوق الكارت، بزوايا عليا مدوّرة زي الصورة.
        card.addView(View(this).apply {
            background = android.graphics.drawable.GradientDrawable().apply {
                val r = 12f * d
                cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f)
                setColor(color)
            }
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, px(5))
        })
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(px(8), px(8), px(8), px(10))
        }
        body.addView(TextView(this).apply {
            text = title
            textSize = Tokens.small
            setTypeface(Fonts.weight(this@MainActivity, Fonts.BOLD))
            setTextColor(color)
            gravity = Gravity.CENTER
        })
        val value = TextView(this).apply {
            text = "—"
            textSize = 20f
            setTypeface(Fonts.weight(this@MainActivity, Fonts.BLACK))
            setTextColor(color)
            gravity = Gravity.CENTER
            isSingleLine = true
            setPadding(0, px(2), 0, px(2))
        }
        body.addView(value)
        // **شيب العملة** (و«لنا»/«علينا» على كروت الأرصدة): بيضة فاتحة بحافة، زي الصورة.
        val chips = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER
        }
        if (chipLabel != null) chips.addView(pill(chipLabel))
        chips.addView(pill(Currency.symbol))
        body.addView(chips)
        val note = TextView(this).apply {
            text = ""
            textSize = Tokens.micro
            setTextColor(Tokens.textSecondary)
            gravity = Gravity.CENTER
            visibility = View.GONE
        }
        body.addView(note)
        card.addView(body)
        return Triple(card, value, note)
    }

    /** شيب صغير رمادي فاتح بحافة — نفس شكل شيب العملة في التصميم. */
    private fun pill(label: String): TextView {
        val d = resources.displayMetrics.density
        return TextView(this).apply {
            text = label
            textSize = Tokens.micro
            setTextColor(Tokens.textSecondary)
            setTypeface(Fonts.weight(this@MainActivity, Fonts.BOLD))
            setPadding((7 * d).toInt(), (2 * d).toInt(), (7 * d).toInt(), (3 * d).toInt())
            background = android.graphics.drawable.GradientDrawable().apply {
                cornerRadius = 7f * d
                setColor(Tokens.surfaceAlt)
                setStroke((1 * d).toInt(), Tokens.border)
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { setMargins((3 * d).toInt(), 0, (3 * d).toInt(), 0) }
        }
    }

    /** وزن كارت في صف من اتنين + المسافة بينهم. */
    private fun cardWeight(start: Int, top: Int, end: Int, bottom: Int): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            setMargins(dp(start), dp(top), dp(end), dp(bottom))
        }

    /** **تقرير المبيعات** من كارت: نفس الشاشة اللي في قايمة التقارير، بفترة تبدأ من [from]. */
    private fun openSalesReport(from: String) {
        val today = java.time.LocalDate.now(BackupStore.CAIRO).toString()
        startActivity(
            Intent(this, ReportScreenActivity::class.java)
                .putExtra("kind", Reports.Kind.PROFIT.name)
                .putExtra("from", from)
                .putExtra("to", today),
        )
    }

    /** **يكتب الأربعة** — `null` معناها «مش قادر أحسب» فتتكتب شرطة، مش صفر كذّاب. */
    private fun fillCards(c: BackupStore.HomeCards?) {
        // **الرقم من غير رمز**: الرمز في الشيب تحته (زي التصميم)، فمفيش رمز مكرر مرتين.
        cardToday?.text = if (c == null) "—" else Paper.amount(c.todaySales)
        cardMonth?.text = if (c == null) "—" else Paper.amount(c.monthSales)
        cardSupplier?.text = if (c == null) "—" else Paper.amount(c.supplierDue)
        cardCustomer?.text = if (c == null) "—" else Paper.amount(c.customerDue)
        // **«بعد خصم أرصدة دائنة»**: بتظهر بس لو فيه خصم فعلًا — الرقم اللي فوق صافي، والسطر
        // ده بيقول الخصم قد إيه، عشان الرقم ما يبقاش مفاجأة.
        val credits = c?.customerCredits ?: 0.0
        val note = cardCustomerNote ?: return
        if (credits > 0.004) {
            note.text = "بعد خصم أرصدة دائنة " + Paper.amount(credits) + " " + Currency.symbol
            note.visibility = View.VISIBLE
        } else {
            note.text = ""
            note.visibility = View.GONE
        }
    }

    /**
     * **بلاطة عمل من الثيم**: لون وظيفي + شيب أيقونة + اسم الوظيفة، بظل حاد بلون أغمق
     * وخط أبيض رفيع فوق. مفيش صور ولا بلور.
     */
    private fun actionTile(label: String, symbol: String, base: Int, dark: Int, onClick: () -> Unit): View {
        val d = resources.displayMetrics.density
        val tile = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = Tokens.tile(this@MainActivity, base, dark)
            setPadding(dp(6), dp(10), dp(6), dp(12))
            isClickable = true
            isFocusable = true
            minimumHeight = (84 * d).toInt()
            setOnClickListener { onClick() }
        }
        val chip = TextView(this).apply {
            text = symbol
            textSize = 15f
            gravity = Gravity.CENTER
            setTextColor(base)
            background = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.RECTANGLE
                cornerRadius = 11 * d
                setColor(Tokens.surface)
            }
        }
        val s = (30 * d).toInt()
        tile.addView(chip, LinearLayout.LayoutParams(s, s))
        tile.addView(
            TextView(this).apply {
                text = label
                textSize = 12f
                gravity = Gravity.CENTER
                setTextColor(Tokens.surface)
                setTypeface(Fonts.weight(this@MainActivity, Fonts.BOLD))
                setPadding(0, dp(6), 0, 0)
            },
        )
        return tile
    }

    /**
     * **بلاطة بأيقونة مرسومة** (`res/drawable`) بدل حرف.
     *
     * الحروف الهندسية اللي كانت متعيّنة لـ«العهدة» (◉) و«المخازن» (▧) و«الشيكات» (◫) هي
     * **حروف من خط الجهاز مش صور**: الجهاز اللي خطه مالوش الشكل ده بيرسم مكانها مربع أو
     * مستطيل أو دايرة فاضية — وده اللي مينا شافه على تليفونه. الأيقونات دي vector جوه
     * التطبيق، فشكلها واحد على كل جهاز، وبنفس مقاس ولون شيب باقي البلاطات (٣٠dp أبيض،
     * أيقونة ١٨dp بلون البلاطة).
     */
    /**
     * **بلاطة الرئيسية** — بتاخد صورة اختيارية (`imageRes`).
     *
     * لما الصورة تيجي: بتملا البلاطة (`CENTER_CROP`) وفوقها طبقة تعتيم، والنص بيفضل أبيض عريض
     * بظل + شريط خفيف تحته — لأن صور كتير فاتحة والنص الأبيض عليها بيختفي. ولما مفيش صورة،
     * البلاطة زي ما هي بلونها وأيقونتها.
     *
     * **المقاس**: `TILE_HEIGHT_DP` — نفس ارتفاع كل البلاطات، والصورة بتتظبط عليه.
     */
    private fun actionTile(
        label: String,
        iconRes: Int,
        base: Int,
        dark: Int,
        imageRes: Int? = null,
        onClick: () -> Unit,
    ): View {

        val d = resources.displayMetrics.density
        val tile = android.widget.FrameLayout(this).apply {
            isClickable = true
            isFocusable = true
            minimumHeight = dp(TILE_HEIGHT_DP)
            background = Tokens.tile(this@MainActivity, base, dark)
            setOnClickListener { onClick() }
            // **حواف مدوّرة للصورة كمان** — من غير القص الصورة بتطلع مربعة فوق بلاطة مدوّرة.
            outlineProvider = object : android.view.ViewOutlineProvider() {
                override fun getOutline(view: View, outline: android.graphics.Outline) {
                    outline.setRoundRect(0, 0, view.width, view.height, 14 * d)
                }
            }
            clipToOutline = true
        }
        if (imageRes != null) {
            tile.addView(
                android.widget.ImageView(this).apply {
                    setImageResource(imageRes)
                    scaleType = android.widget.ImageView.ScaleType.CENTER_CROP
                    contentDescription = label
                },
                android.widget.FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT,
                ),
            )
            // **طبقة تعتيم**: النص أبيض — على صورة فاتحة بيختفي من غيرها.
            tile.addView(
                View(this).apply { setBackgroundColor(0x59000000) },
                android.widget.FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT,
                ),
            )
        }
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(6), dp(10), dp(6), dp(12))
        }
        val chip = LinearLayout(this).apply {
            gravity = Gravity.CENTER
            background = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.RECTANGLE
                cornerRadius = 11 * d
                setColor(Tokens.surface)
            }
        }
        val side = (30 * d).toInt()
        val glyph = (18 * d).toInt()
        chip.addView(
            android.widget.ImageView(this).apply {
                setImageResource(iconRes)
                setColorFilter(base)
                contentDescription = label
            },
            LinearLayout.LayoutParams(glyph, glyph),
        )
        content.addView(chip, LinearLayout.LayoutParams(side, side))
        content.addView(
            TextView(this).apply {
                text = label
                textSize = 12f
                gravity = Gravity.CENTER
                setTextColor(Tokens.surface)
                setTypeface(Fonts.weight(this@MainActivity, Fonts.BOLD))
                setPadding(dp(6), dp(6), dp(6), dp(2))
                // **الظل والشريط**: بيخلّوا النص مقروء فوق أي صورة، وبيبانوا برضه على اللون المسطح.
                setShadowLayer(4f, 0f, 1f, 0xCC000000.toInt())
                if (imageRes != null) {
                    background = android.graphics.drawable.GradientDrawable().apply {
                        cornerRadius = 8 * d
                        setColor(0x66000000)
                    }
                }
            },
        )
        tile.addView(
            content,
            android.widget.FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT,
            ),
        )
        return tile
    }

    private fun pickBackup() {
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
        }
        startActivityForResult(i, 42)
    }

    @Deprecated("Activity result without AndroidX")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (resultCode != RESULT_OK) return
        if (requestCode == 43) {
            data?.data?.let { exportTo(it) }
            return
        }
        if (requestCode != 42) return
        val uri = data?.data ?: return
        val fileName = try {
            contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
        } catch (e: Throwable) { null } ?: "ملف"
        // **ملف جديد** ⇒ عدّاد محاولات كلمة السر يبدأ من الأول (عيب ٣٩).
        RestoreFlow.resetPasswordAttempts()
        importFrom(uri, fileName)
    }

    /**
     * **استيراد/استرجاع ملف من الشاشة الرئيسية** (ob-111j): دالة مستقلة عشان إعادة المحاولة بعد
     * كلمة السر تنادي نفس المسار. قبل كده الكود كان جوه `onActivityResult`، فلما `RestoreFlow`
     * رجّع «كلمة السر مش مظبوطة» ما كانش فيه أي مكان يسأل ويعيد — النسخة المشفّرة كانت طريق مسدود.
     */
    private fun importFrom(uri: android.net.Uri, fileName: String) {
        stats.text = "بيستورد $fileName…"
        cancelFlag.set(false)
        cancelImport?.visibility = View.VISIBLE
        val importStart = SystemClock.uptimeMillis()
        Thread {
            fun reopen() {
                AndroidDb.closeCurrent()
                db = AndroidDb.get(this)
                count = db.countInvoices()
            }
            try {
                val raw = contentResolver.openInputStream(uri)
                    ?: throw IllegalStateException("مش قادر يفتح الملف")
                val stream = java.io.BufferedInputStream(raw, 1 shl 16)
                // **نوع الملف من أول بايتاته**: نسختنا الاحتياطية مضغوطة gzip، وملف «احفظ الفواتير» SQLite.
                val head = ByteArray(16)
                stream.mark(16)
                var got = 0
                while (got < 16) {
                    val n = stream.read(head, got, 16 - got)
                    if (n <= 0) break
                    got += n
                }
                stream.reset()
                val isSqlite = got >= 15 && String(head, 0, 15, Charsets.US_ASCII) == "SQLite format 3"
                if (isSqlite) {
                    // **«احفظ الفواتير»**: الملف بيتحفظ في الكاش عشان يتفتح كقاعدة، وبعدها استيراد بمرحلة.
                    val dbFile = java.io.File(cacheDir, "hafez-import.db")
                    java.io.FileOutputStream(dbFile).use { out -> stream.copyTo(out, 1 shl 16) }
                    try { stream.close() } catch (ignored: Throwable) {}
                    val s = AndroidDb.importHafezStaged(
                        this,
                        dbFile,
                        onProgress = { line ->
                            if (cancelFlag.get()) throw BackupStore.ImportCancelled()
                            val secs = (SystemClock.uptimeMillis() - importStart) / 1000
                            runOnUiThread { stats.text = "$line · $secs ثانية" }
                        },
                        shouldCancel = { cancelFlag.get() },
                    )
                    try { dbFile.delete() } catch (ignored: Throwable) {}
                    reopen()
                    runOnUiThread {
                        cancelImport?.visibility = View.GONE
                        resetList()
                        val secs = (SystemClock.uptimeMillis() - importStart) / 1000
                        stats.setTextColor(Tokens.textFaint)
                        stats.text = "استوردت $fileName (احفظ الفواتير): ${s.invoices} فاتورة · ${s.items} بند · ${s.payments} سند · $secs ثانية"
                        loadPage()
                    }
                    return@Thread
                }
                // **نفس مسار شاشة «نسخة احتياطية» بالحرف** (ob-111g): الزر ده كان بيستبدل القاعدة
                // بـ`importStaged` على طول — من غير فحص قبل ولا تحقق بعد — والاستيراد بيمسح الملف
                // القديم بعد التبديل، يعني مفيش رجوع. ملف سليم الشكل وناقص صفوف كان يمسح شغل
                // المستخدم ويقول «استوردت ٤٠٠٠ فاتورة». الخمس بوابات بقت في `RestoreFlow` مرة واحدة.
                val restoreIn = File(cacheDir, "almandoub-restore-in-" + System.nanoTime() + ".json.gz")
                val result = try {
                    FileOutputStream(restoreIn).use { out ->
                        stream.copyBounded(out, BackupLimits.MAX_FILE_BYTES, "الملف")
                    }
                    try { stream.close() } catch (ignored: Throwable) {}
                    RestoreFlow.run(this, restoreIn, db) { line ->
                        val secs = (SystemClock.uptimeMillis() - importStart) / 1000
                        runOnUiThread { stats.text = "$line · $secs ثانية" }
                    }
                } finally {
                    try { restoreIn.delete() } catch (ignored: Throwable) {}
                }
                db = result.db
                reopen()
                runOnUiThread {
                    cancelImport?.visibility = View.GONE
                    resetList()
                    val secs = (SystemClock.uptimeMillis() - importStart) / 1000
                    stats.setTextColor(if (result.ok) Tokens.textFaint else Tokens.negative)
                    stats.text = result.headline + " · $secs ثانية"
                    if (result.wrongPassword) {
                        // **نفس سؤال كلمة السر اللي في شاشة النسخة الاحتياطية** (ob-111j) —
                        // مكان واحد في `RestoreFlow`، مش كود متكرر في شاشتين.
                        RestoreFlow.askPassword(this) { importFrom(uri, fileName) }
                    } else if (!result.ok) {
                        Tokens.dialog(this)
                            .setTitle(result.headline)
                            .setMessage(result.lines.joinToString("\n").ifBlank { "مفيش تفاصيل." })
                            .setPositiveButton("تمام", null)
                            .show()
                    }
                    loadPage()
                }
                return@Thread
            } catch (e: BackupStore.ImportCancelled) {
                reopen()
                runOnUiThread {
                    cancelImport?.visibility = View.GONE
                    stats.setTextColor(Tokens.textFaint)
                    stats.text = "اتلغى الاستيراد — بياناتك القديمة زي ما هي."
                    resetList()
                    loadPage()
                }
            } catch (e: Throwable) {
                // **فشل بصوت عالي، والقديم زي ما هو**: قاعدة المرحلة بتتمسح ومفيش حالة نص-نص.
                android.util.Log.e("AlMandoub", "الاستيراد فشل", e)
                CrashLog.record(this, "error", "الاستيراد فشل: " + e.message, e.stackTraceToString())
                reopen()
                runOnUiThread {
                    cancelImport?.visibility = View.GONE
                    stats.setTextColor(Tokens.negative)
                    stats.text = "الاستيراد فشل — بياناتك القديمة زي ما هي. جرّب الملف تاني."
                    resetList()
                    loadPage()
                }
            }
        }.start()
    }
}
