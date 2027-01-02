package com.almandoub.nativeapp

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView

/**
 * **كل الألوان والمقاسات في مكان واحد** — الشاشات ما بتنطقش لون ولا مقاس بنفسها.
 * الثيم الجديد بيتغيّر هنا بس، والشاشات بتفضل زي ما هي.
 *
 * قواعد مينا اللي الثيم ما يكسرهاش:
 * - **الأرقام أعلى حاجة في الشاشة**: `number` أكبر من أي نص تاني.
 * - **صفر صور، صفر بلور، صفر حركة**: كل حاجة رسم بسيط (خلفية لون + حدود).
 */
object Tokens {

    // ——— ألوان الثيم المعتمد (theme.json v1.0): ورق كريمي، حبر، وحواف ———
    val bg = Color.parseColor("#FBF4E8")
    val surface = Color.parseColor("#FFFDF7")
    val surfaceAlt = Color.parseColor("#FBF4E8")
    val textPrimary = Color.parseColor("#13202E")
    val textBody = Color.parseColor("#13202E")
    val textSecondary = Color.parseColor("#5A6773")
    val textMuted = Color.parseColor("#939CA6")
    val textFaint = Color.parseColor("#5A6773")
    val accent = Color.parseColor("#0FA98F")
    val accentDark = Color.parseColor("#046B5A")
    val positive = Color.parseColor("#12A150")
    val negative = Color.parseColor("#FF5B45")
    val negativeDark = Color.parseColor("#B0361F")
    val warning = Color.parseColor("#FFB01F")
    val warningDark = Color.parseColor("#8A6A2E")
    val purchase = Color.parseColor("#6C4BE0")
    val info = Color.parseColor("#2E8BFF")
    val border = Color.parseColor("#E7DCC9")
    val dashed = Color.parseColor("#D9CCB4")
    val barBg = Color.parseColor("#10433F")
    val navy1 = Color.parseColor("#10433F")
    val navy2 = Color.parseColor("#062629")
    val navy3 = Color.parseColor("#155049")
    val cream1 = Color.parseColor("#FFF3DC")
    val cream2 = Color.parseColor("#FFE6BE")
    val creamLabel = Color.parseColor("#8A6A2E")
    val creamNumber = Color.parseColor("#0B2B2A")
    // ——— المستندات الجديدة: **لكل نوع لونه** (قرار مينا) ———
    // الطلبية أخضر (شاشتها هي شاشة الفاتورة بنفس التصميم، والخلفية بس هي اللي بتختلف)،
    // وعرض السعر سماوي. اللون بيتغيّر هنا بس، والشاشات بتقراه.
    val docOrder = Color.parseColor("#12A150")
    val docOrderDark = Color.parseColor("#086831")
    val docOrderBg = Color.parseColor("#F1F8F2")
    val docQuote = Color.parseColor("#2E8BFF")
    val docQuoteDark = Color.parseColor("#1559B4")
    val docQuoteBg = Color.parseColor("#F2F7FE")

    // درجات الظل الحاد لكل لون وظيفي (من theme.json)
    val violetDark = Color.parseColor("#3F23A2")
    val skyDark = Color.parseColor("#1559B4")
    val greenDark = Color.parseColor("#086831")
    val mangoDark = Color.parseColor("#B06A00")
    val coralDark = Color.parseColor("#B93322")

    // ——— المقاسات ———
    /** سلم الخط من الثيم: الأرقام أعلى صوت، ورقم واحد بطل لكل شاشة. */
    const val heroNumber = 39f
    const val screenNumber = 30f
    const val statNumber = 18f
    const val rowNumber = 14f
    const val number = 30f
    const val numberSmall = 18f
    const val title = 19f
    const val rowTitle = 13f
    const val body = 14f
    const val label = 13f
    const val small = 11.5f
    const val caption = 10f
    const val micro = 9f

    // ——— الشكل ———
    const val cornerDp = 14f
    const val borderDp = 1f
    const val padDp = 12
    const val gapDp = 8

    /**
     * **وصفة الرفع من الثيم**: حافة حادة بلون أغمق (offset ثابت، من غير blur) + خط أبيض رفيع
     * فوق. الظل الناعم بيتحط على الحاوية بـ`softShadow`. مفيش صور ولا بلور ولا أنيميشن.
     */
    fun plate(context: Context, fill: Int = cream1, edge: Int = border): android.graphics.drawable.Drawable {
        val d = context.resources.displayMetrics.density
        val face = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cornerDp * d
            setColor(fill)
            setStroke((borderDp * d).toInt(), Color.WHITE)
        }
        val shadow = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cornerDp * d
            setColor(edge)
        }
        val layers = android.graphics.drawable.LayerDrawable(arrayOf(shadow, face))
        layers.setLayerInset(1, 0, 0, 0, (5 * d).toInt())
        return layers
    }

    /** بلاطة بلون وظيفي: نفس الحافة الحادة، والظل بلون أغمق من اللون نفسه. */
    fun tile(context: Context, fill: Int = surfaceAlt, edge: Int = accentDark): android.graphics.drawable.Drawable =
        plate(context, fill, edge)

    /** **ارتفاع البلاطة** — نفس مقاس بلاطات الرئيسية. */
    const val tileHeightDp = 96

    /**
     * **بلاطة زي بلاطات الرئيسية بالحرف** (٢ يناير ٢٠٢٧): نفس المقاس ونفس الشريحة ونفس الخط —
     * عشان شاشة الإعدادات تبقى شبكة زي الرئيسية مش قايمة أزرار. الألوان بتيجي من النداء،
     * فمفيش لون بيتغيّر هنا.
     */
    fun tileButton(
        context: Context,
        label: String,
        iconRes: Int,
        fill: Int,
        edge: Int,
        onClick: () -> Unit,
    ): View {
        val d = context.resources.displayMetrics.density
        fun px(v: Int) = (v * d).toInt()
        val tile = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = android.view.Gravity.CENTER
            background = tile(context, fill, edge)
            setPadding(px(6), px(10), px(6), px(12))
            isClickable = true
            isFocusable = true
            minimumHeight = px(tileHeightDp)
            setOnClickListener { onClick() }
        }
        val chip = LinearLayout(context).apply {
            gravity = android.view.Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = 11 * d
                setColor(surface)
            }
        }
        chip.addView(
            android.widget.ImageView(context).apply {
                setImageResource(iconRes)
                setColorFilter(fill)
                contentDescription = label
            },
            LinearLayout.LayoutParams(px(18), px(18)),
        )
        tile.addView(chip, LinearLayout.LayoutParams(px(30), px(30)))
        tile.addView(
            TextView(context).apply {
                text = label
                textSize = 12f
                gravity = android.view.Gravity.CENTER
                setTextColor(surface)
                setTypeface(Fonts.weight(context, Fonts.BOLD))
                setPadding(0, px(6), 0, 0)
            },
        )
        return tile
    }

    /** ظل ناعم واحد للعمق — الظل الحاد هو اللي بيعمل الشكل. */
    fun softShadow(view: View, color: Int = textPrimary, radiusDp: Float = 8f) {
        val d = view.resources.displayMetrics.density
        view.setLayerType(View.LAYER_TYPE_SOFTWARE, null)
        view.elevation = 0f
        if (view is TextView) view.setShadowLayer(radiusDp * d, 0f, 3f * d, Color.argb(52, Color.red(color), Color.green(color), Color.blue(color)))
    }

    fun card(context: Context): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        background = tile(context)
        val p = (padDp * context.resources.displayMetrics.density).toInt()
        setPadding(p, p, p, p)
    }

    /** رقم: الخط العريض هو اللي بيخلي الرقم هو الصوت الأعلى في الشاشة. */
    fun numberView(context: Context, text: String, size: Float = number, color: Int = textPrimary): TextView =
        TextView(context).apply {
            this.text = text
            textSize = size
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(color)
        }

    fun labelView(context: Context, text: String, color: Int = textMuted): TextView =
        TextView(context).apply {
            this.text = text
            textSize = label
            setTextColor(color)
        }

    fun captionView(context: Context, text: String): TextView =
        TextView(context).apply {
            this.text = text
            textSize = small
            setTextColor(textMuted)
        }

    /**
     * **زر بعمل الشاشة**: الأساسي بلون الأكسنت ونص أبيض، والتاني بلون الورق وحد أكسنت.
     * الحالة المعطّلة بتفضل باينة معطّلة (نص باهت وخلفية فاتحة) — مش بتتشابه مع الشغّال.
     */
    fun action(context: Context, text: String, primary: Boolean = false): android.widget.Button {
        val d = context.resources.displayMetrics.density
        val fill = if (primary) accent else surface
        // **الزر التاني بحافة تيل رفيعة**: على الورق الكريمي الحد الفاتح كان بيختفي فيبان نص سايب.
        val edge = if (primary) accentDark else accent
        fun shape(bg: Int, stroke: Int) = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cornerDp * d
            setColor(bg)
            setStroke((borderDp * d).toInt(), stroke)
        }
        // **الحالة معطّلة ليها شكلها**: بلاطة فاتحة وحافة باهتة، مش نفس الشكل الشغّال.
        val bg = android.graphics.drawable.StateListDrawable().apply {
            addState(intArrayOf(-android.R.attr.state_enabled), shape(surfaceAlt, border))
            addState(intArrayOf(), shape(fill, edge))
        }
        return android.widget.Button(context).apply {
            this.text = text
            textSize = body
            isAllCaps = false
            setTypeface(typeface, Typeface.BOLD)
            stateListAnimator = null
            minHeight = 0
            minimumHeight = 0
            setPadding(0, (10 * d).toInt(), 0, (10 * d).toInt())
            background = bg
            setTextColor(
                android.content.res.ColorStateList(
                    arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf()),
                    intArrayOf(textMuted, if (primary) surface else accentDark),
                ),
            )
        }
    }

    /**
     * **الديالوج من الثيم**: كل `AlertDialog.Builder` في البرنامج بيتبني من هنا،
     * فالإطار والأزرار والخلفية بيجوا من `AppDialog` مش من أسلوب أندرويد.
     */
    fun dialog(context: Context): android.app.AlertDialog.Builder =
        android.app.AlertDialog.Builder(context, R.style.AppDialog)

    /**
     * **منتقي النظام بلون الثيم**: منتقي التاريخ والوقت مالهمش بديل جاهز، فبنلفّهم في سياق
     * الثيم — نفس الديالوج بالورق والأكسنت، بدل الرمادي الافتراضي.
     */
    fun dialogContext(context: Context): Context =
        android.view.ContextThemeWrapper(context, R.style.AppDialog)

    /**
     * **خانة إدخال من الثيم**: بلاطة ورقية بحافة داخلية وحشو، ونفس `inputType` بتاع
     * `EditText` العادي عشان الكيبورد ما يتغيّرش. بترجّع `EditText` فالتوقيعات القديمة
     * (`num(e: EditText)`) تفضل زي ما هي.
     */
    fun field(context: Context, hint: String = "", inputType: Int = android.text.InputType.TYPE_CLASS_TEXT): android.widget.EditText {
        val d = context.resources.displayMetrics.density
        return android.widget.EditText(context).apply {
            this.hint = hint
            textSize = body
            this.inputType = inputType
            setTextColor(textPrimary)
            setHintTextColor(textMuted)
            background = plate(context, surface, border)
            setPadding((12 * d).toInt(), (12 * d).toInt(), (12 * d).toInt(), (12 * d).toInt())
        }
    }

    /**
     * **زرار أيقونة**: صورة بدل حرف. نفس شكل [action] بالحرف، بس النص فاضي والأيقونة في النص.
     * الأيقونة بتتلوّن بلون الزر التاني (`accentDark`) وبتحط في وصف الوصول للناس اللي بتقرا بالصوت.
     */
    fun iconAction(context: Context, iconRes: Int, description: String, sizeDp: Int = 40): android.widget.Button {
        val d = context.resources.displayMetrics.density
        return action(context, "").apply {
            contentDescription = description
            gravity = android.view.Gravity.CENTER
            minWidth = 0
            minimumWidth = 0
            isAllCaps = false
            val pad = (6 * d).toInt()
            setPadding(pad, pad, pad, pad)
            val px = ((sizeDp - 16) * d).toInt().coerceAtLeast((14 * d).toInt())
            val drawable = context.getDrawable(iconRes)?.mutate()
            drawable?.setBounds(0, 0, px, px)
            drawable?.setTint(accentDark)
            setCompoundDrawables(drawable, null, null, null)
            layoutParams = LinearLayout.LayoutParams((sizeDp * d).toInt(), LinearLayout.LayoutParams.WRAP_CONTENT)
        }
    }

    /**
     * **خانة بحث عليها أيقونة كاميرا جوّه الخانة نفسها** (مش زرار لوحده جنبها): دوسة واحدة
     * على الأيقونة تفتح المسح. بترجع الخانة (للنص والفلترة) والشكل اللي يتحط في الشاشة.
     */
    class SearchBox(val field: android.widget.EditText, val view: android.widget.FrameLayout)

    fun searchWithScan(context: Context, hint: String, onScan: () -> Unit): SearchBox {
        val d = context.resources.displayMetrics.density
        val edit = field(context, hint)
        // مكان الأيقونة جوّه الخانة: حشو زيادة في آخر الخانة (يمين في العربي) عشان النص ما يركبهاش.
        edit.setPaddingRelative(edit.paddingStart, edit.paddingTop, (48 * d).toInt(), edit.paddingBottom)
        val icon = android.widget.ImageView(context).apply {
            // وسم للاختبار: بيتأكد إن الأيقونة جوّه الخانة نفسها مش زرار جنبها.
            tag = "barcode-scan"
            setImageResource(R.drawable.ic_scan_camera)
            contentDescription = "امسح باركود"
            scaleType = android.widget.ImageView.ScaleType.FIT_CENTER
            setPadding((8 * d).toInt(), (8 * d).toInt(), (8 * d).toInt(), (8 * d).toInt())
            setOnClickListener { onScan() }
        }
        val box = android.widget.FrameLayout(context).apply {
            addView(
                edit,
                android.widget.FrameLayout.LayoutParams(
                    android.view.ViewGroup.LayoutParams.MATCH_PARENT,
                    android.view.ViewGroup.LayoutParams.WRAP_CONTENT,
                ),
            )
            addView(
                icon,
                android.widget.FrameLayout.LayoutParams((40 * d).toInt(), (40 * d).toInt(), android.view.Gravity.CENTER_VERTICAL or android.view.Gravity.END).apply {
                    marginEnd = (4 * d).toInt()
                },
            )
        }
        return SearchBox(edit, box)
    }

    /** شريحة نص: حباية بلون فاتح وحد — للوحدات والحالات، مش زر رمادي افتراضي. */
    fun chip(context: Context, label: String, tappable: Boolean = false): TextView {
        val d = context.resources.displayMetrics.density
        return TextView(context).apply {
            text = label
            textSize = caption
            gravity = android.view.Gravity.CENTER
            setTypeface(typeface, if (tappable) Typeface.BOLD else Typeface.NORMAL)
            setTextColor(if (tappable) accentDark else textSecondary)
            setPadding((6 * d).toInt(), (3 * d).toInt(), (6 * d).toInt(), (3 * d).toInt())
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = 999f * d
                setColor(if (tappable) surfaceAlt else surface)
                setStroke((borderDp * d).toInt(), if (tappable) accent else border)
            }
        }
    }

    /** **صورة العميل**: دايرة بحرف الاسم الأول، لونها ثابت للاسم — بدل صورة مرفوعة. */
    fun avatar(context: Context, name: String, sizeDp: Int = 38): TextView {
        val d = context.resources.displayMetrics.density
        val palette = intArrayOf(accent, coralDark, violetDark, mangoDark, greenDark, accentDark)
        val key = name.trim().ifEmpty { "؟" }
        val color = palette[Math.floorMod(key.hashCode(), palette.size)]
        val initial = key.substring(0, 1)
        return TextView(context).apply {
            text = initial
            textSize = 16f
            gravity = android.view.Gravity.CENTER
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(surface)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(color)
            }
            layoutParams = LinearLayout.LayoutParams((sizeDp * d).toInt(), (sizeDp * d).toInt())
        }
    }

    /** حباية نوع: نص بلونه على خلفية من نفس اللون فاتحة — «نقدي/آجل» تبان حباية مش نص سايب. */
    fun pill(context: Context, label: String, color: Int): TextView {
        val d = context.resources.displayMetrics.density
        return TextView(context).apply {
            text = label
            textSize = caption
            gravity = android.view.Gravity.CENTER
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(color)
            setPadding((8 * d).toInt(), (3 * d).toInt(), (8 * d).toInt(), (3 * d).toInt())
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = 999f * d
                setColor(android.graphics.Color.argb(30, android.graphics.Color.red(color), android.graphics.Color.green(color), android.graphics.Color.blue(color)))
            }
        }
    }

    /** **سطر قايمة ككارت**: بلاطة ورقية بحافة وظل + حشو. نفس الشكل في كل شاشة قوايم. */
    fun cardify(row: View) {
        val d = row.resources.displayMetrics.density
        row.background = plate(row.context, surface, border)
        row.setPadding((12 * d).toInt(), (10 * d).toInt(), (12 * d).toInt(), (14 * d).toInt())
    }

    /** مسافة بين الكروت: فاصل بلون الورق بدل الخط الرمادي الافتراضي. */
    fun spacedList(list: android.widget.ListView) {
        val d = list.resources.displayMetrics.density
        list.divider = android.graphics.drawable.ColorDrawable(bg)
        list.dividerHeight = (8 * d).toInt()
        list.setPadding((8 * d).toInt(), 0, (8 * d).toInt(), 0)
        list.clipToPadding = false
    }

    /** **رقم أو كود في اتجاه LTR معزول**: «+201270650961» ما يتقلبش جوه نص عربي. */
    fun ltr(text: String): String = "\u2066" + text + "\u2069"

    /**
     * **دالة الفلوس الواحدة**: `6,240.00`. كل شاشة وكل ورقة بتقرا من هنا — مفيش صيغة
     * مكتوبة بالإيد في أي ملف تاني. نفس اللي بتطبعه الفاتورة بالحرف.
     */
    /**
     * **رقم مالي على الشاشة** — بيحترم مفتاح «إخفاء المبالغ» ([Amounts.hidden]): لو المستخدم
     * شغّله، كل الأرقام المالية بتبقى نجوم لحد ما يدوس عليها.
     *
     * **المطبوعات والملفات المصدَّرة مش من هنا** — دي بتروح بـ`Paper.amount`/`Paper.money`
     * مباشرة، فالإخفاء ما بيمسّش فاتورة مطبوعة ولا ملف Excel.
     */
    fun money(v: Double): String = if (Amounts.hidden) Security.MASK else Paper.money(v)

    /** فلوس جوه سطر عربي: نفس الرقم + عزل اتجاه. */
    fun moneyLtr(v: Double): String = ltr(money(v))

    /**
     * **رقم للتحرير جوه خانة**: من غير فواصل ولا صيغة — `6240.5` مش `6,240.50`.
     * الخانة اللي بتتحوّل لرقم بتقرا اللي فيها، فالفواصل بتوقف الحساب.
     */
    fun editNumber(v: Double): String =
        if (v == Math.floor(v) && !v.isInfinite() && Math.abs(v) < 1e15) v.toLong().toString()
        else java.math.BigDecimal.valueOf(v).stripTrailingZeros().toPlainString()

    /**
     * **قراءة رقم مكتوب بأي صيغة عرض**: بتشيل الفواصل وعلامات العزل قبل التحويل.
     * عشان لو رقم منسّق وصل لخانة أو لسطر بيتقرا تاني، الحساب ما يقفش ويسجّل صفر.
     */
    fun parseNumber(text: CharSequence?): Double? {
        var t = (text ?: "").toString()
            .replace(",", "").replace("\u066C", "")
            .replace("\u2066", "").replace("\u2069", "").trim()
        // **الأرقام العربية بتتحوّل قبل الحساب** (٢ يناير ٢٠٢٧): «٢٠» كانت بترجع null، فالسطر
        // كان بيتحفظ بكمية ١. نفس الحكاية للفارسية، والفاصلة العربية العشرية «٫».
        val normalized = StringBuilder(t.length)
        for (ch in t) {
            normalized.append(
                when (ch) {
                    in '\u0660'..'\u0669' -> '0' + (ch - '\u0660')
                    in '\u06F0'..'\u06F9' -> '0' + (ch - '\u06F0')
                    '\u066B' -> '.'
                    else -> ch
                }
            )
        }
        t = normalized.toString()
        // **رمز العملة ما يوقفش الحساب**: رقم منسّق بلاصق فيه الرمز لو وصل لخانة، بيتقري.
        val symbol = Currency.symbol
        if (symbol.isNotEmpty()) t = t.replace(symbol, "")
        return t.replace("\u00A0", "").trim().toDoubleOrNull()
    }

    fun rtl(view: View) {
        view.layoutDirection = View.LAYOUT_DIRECTION_RTL
    }
}
