package com.almandoub.nativeapp

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **البرنامج والتفعيل**: منع تصوير الشاشة · العملة · الضريبة · ملاحظة الفاتورة · النسخة والتفعيل.
 * (التحديثات وبيانات الجهاز والخصوصية و«عن البرنامج» انتقلوا لشاشة «عن البرنامج» — ٢ يناير ٢٠٢٧.)
 *
 * بتيجي من بلاطة «البرنامج والتفعيل» في الإعدادات (قرار مينا، ٢ يناير ٢٠٢٧): الإعدادات شبكة
 * بلاطات، وكل بلاطة بتفتح شاشة فيها كل حاجة تخصها — مش كل الكروت مسطّحة في شاشة واحدة.
 *
 * المحتوى نفسه **منقول بالحرف** من شاشة الإعدادات القديمة: مفيش رقم ولا إعداد اتغيّر.
 */
class ProgramSettingsActivity : ChildActivity() {

    private lateinit var db: BackupStore

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // نفس بوابة الإعدادات: الشاشة دي بتغيّر نسبة الضريبة والعملة وملاحظة الفاتورة.
        StoreInfo.refusalForPermission(this, "settings")?.let {
            setContentView(TextView(this).apply { text = it; textSize = 16f; setPadding(24, 48, 24, 24) })
            return
        }
        try {
            db = AndroidDb.get(this)
            build()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun build() {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 24, 24, 96)
        }
        val scroll = ScrollView(this); scroll.addView(col)

        // **منع تصوير الشاشة**: مفتاح **مستقل**، **مقفول افتراضيًا**. مينا بيشتغل بالسكرين شوت
        // (صورة الفاتورة تتبعت واتساب)، فالقفل ما بيتفعّلش غير لما هو يشغّله من هنا بنفسه.
        // مفيش أي ربط بالرقم السري ولا بالدور ولا بقفل الشاشة — مفتاح لوحده. (قراره، ١ يناير ٢٠٢٧.)
        val screenCard = card()
        screenCard.addView(title("منع تصوير الشاشة"))
        val screenSwitch = android.widget.Switch(this).apply {
            isChecked = ScreenGuard.enabled(this@ProgramSettingsActivity)
            text = "امنع السكرين شوت"
            textSize = 16f
            setTextColor(Tokens.textPrimary)
            setPadding(0, 10, 0, 10)
            // المستمع بيتحط **بعد** ما الحالة تتقرا، عشان ما يتسجلش تشغيل من نفسه وقت فتح الشاشة.
            setOnCheckedChangeListener { _, on ->
                ScreenGuard.setEnabled(this@ProgramSettingsActivity, on)
                // الشاشة اللي قدامه تتغير في نفس اللحظة، مش بعد ما يخرج ويرجع.
                ScreenGuard.secure(this@ProgramSettingsActivity)
                android.widget.Toast.makeText(
                    this@ProgramSettingsActivity,
                    if (on) "السكرين شوت اتقفل على كل شاشات البرنامج" else "السكرين شوت شغال عادي",
                    android.widget.Toast.LENGTH_SHORT,
                ).show()
            }
        }
        screenCard.addView(screenSwitch)
        screenCard.addView(
            small(
                "مقفول افتراضيًا: تقدر تاخد سكرين شوت من أي شاشة وتبعته. لو شغّلته، البرنامج بيمنع " +
                    "السكرين شوت وتسجيل الشاشة على كل شاشاته، والصورة ما بتظهرش في «الشاشات الأخيرة». " +
                    "المفتاح مش مربوط بأي قفل تاني، وبيتشال بنفس الدوسة."
            )
        )
        col.addView(screenCard)

        // **العملة: قايمة اختيار، مش خانة كتابة** (قرار مينا ٢ يناير ٢٠٢٧). الاختصار هو اللي
        // بيظهر على كل رقم مالي في البرنامج (شاشات وتقارير ومطبوعات ومشاركة).
        // **مفيش تحويل عملات**: الأرقام المحفوظة ما بتتغيّرش، الرمز بس هو اللي بيتغيّر.
        val currencyCard = card()
        currencyCard.addView(title("العملة"))
        val current = db.currencySymbol() ?: Currencies.DEFAULT.code
        val chosen = TextView(this).apply {
            text = Currencies.labelFor(current)
            textSize = 17f
            setTextColor(Tokens.textPrimary)
            setPadding(dp(14), dp(12), dp(14), dp(14))
            background = Tokens.plate(this@ProgramSettingsActivity, Tokens.surface, Tokens.border)
            isClickable = true
            isFocusable = true
            setOnClickListener { pickCurrency() }
        }
        currencyCard.addView(chosen)
        currencyCard.addView(small("دوس على العملة تختار من القايمة. الاختصار بيظهر على كل الأرقام."))
        currencyCard.addView(
            small(
                "تغيير العملة بيغيّر الاختصار بس — الأرقام زي ما هي، مفيش تحويل عملات. " +
                    "الافتراضي " + Currencies.DEFAULT.label + "."
            )
        )
        col.addView(currencyCard)
        // **الضريبة**: نسبة بتكتبها كل شركة — مفيش رقم محفور في الكود، والافتراضي صفر (مطفية).
        val taxCard = card()
        taxCard.addView(title("ضريبة القيمة المضافة"))
        val currentRate = TextView(this).apply {
            text = "النسبة الحالية: " + taxRateText(db.taxRate()) + "٪"
            textSize = 16f
            setTextColor(Tokens.textPrimary)
            setPadding(0, 4, 0, 8)
        }
        taxCard.addView(currentRate)
        val rateField = Tokens.field(this).apply {
            hint = "نسبة الضريبة ٪"
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL
            textSize = 16f
            setText(taxRateText(db.taxRate()))
        }
        taxCard.addView(rateField)
        val rateResult = TextView(this).apply { textSize = 14f; setPadding(8, 8, 8, 8) }
        val saveRate = Tokens.action(this, "احفظ نسبة الضريبة")
        saveRate.setOnClickListener {
            // **النص الغلط ما يبقاش صفر**: «صفر» معناها مطفية، فلو الحقل فيه حاجة مش رقم نقول له.
            val typed = rateField.text.toString()
            val v = normalizeTaxRateText(typed)?.toDoubleOrNull()
            if (v == null || v < 0.0 || v > 100.0) {
                rateResult.text = "اكتب نسبة من ٠ لـ١٠٠ — زي ١٤ أو ١٤٫٥، أو ٠ لو عايز تطفيها."
                rateResult.setTextColor(Tokens.negative)
            } else {
                db.setTaxRate(v)
                rateField.setText(taxRateText(v))
                currentRate.text = "النسبة الحالية: " + taxRateText(v) + "٪"
                rateResult.text = if (v == 0.0) {
                    "الضريبة مطفية — مفيش سطر ضريبة في أي فاتورة جديدة."
                } else {
                    "الضريبة بقت " + taxRateText(v) + "٪ — بتتحسب على إجمالي الفاتورة بعد الخصم وبتتضاف فوقه."
                }
                rateResult.setTextColor(Tokens.positive)
            }
        }
        taxCard.addView(saveRate)
        taxCard.addView(rateResult)
        taxCard.addView(
            small(
                "الفواتير المحفوظة قبل التغيير ما بتتغيّرش: ضريبة كل مستند محفوظة عليه بنسبته وقت الحفظ، " +
                    "والمرتجع بيرجّع ضريبته بنسبة فاتورته الأصلية — مش بنسبة النهاردة."
            )
        )
        col.addView(taxCard)
        // النص الافتراضي بيتنسخ إلى الفاتورة الجديدة وقت فتحها؛ تغيير الإعداد لا يغيّر القديم.
        val footerCard = card()
        footerCard.addView(title("ملاحظة أسفل الفاتورة"))
        val footerField = Tokens.field(this).apply {
            hint = "اكتب ملاحظة من سطرين بحد أقصى"
            textSize = 15f
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE
            minLines = 2
            maxLines = 2
            setText(db.appSetting(InvoiceFooterNote.SETTING_KEY).orEmpty())
        }
        footerField.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: android.text.Editable?) {
                val currentText = s?.toString().orEmpty()
                if (currentText.count { it == '\n' } > 1) {
                    footerField.removeTextChangedListener(this)
                    footerField.setText(InvoiceFooterNote.normalize(currentText))
                    footerField.setSelection(footerField.text.length)
                    footerField.addTextChangedListener(this)
                }
            }
        })
        footerCard.addView(footerField)
        footerCard.addView(Tokens.action(this, "احفظ الملاحظة", primary = true).apply {
            setOnClickListener {
                val note = InvoiceFooterNote.normalize(footerField.text.toString())
                db.setAppSetting(InvoiceFooterNote.SETTING_KEY, note)
                android.widget.Toast.makeText(this@ProgramSettingsActivity, "اتحفظت الملاحظة", android.widget.Toast.LENGTH_SHORT).show()
                build()
            }
        })
        footerCard.addView(small("بتظهر في الفاتورة والشاشة والطباعة والمشاركة. الفواتير الجديدة تاخد النص الحالي؛ تعديل الإعداد ما يغيّرش الفواتير القديمة."))
        col.addView(footerCard)


        val versionCard = card()
        versionCard.addView(title("النسخة"))
        // **حالة الترخيص من المصدر الواحد** (`LicenseStore`): التوقيع بيتحقق كل مرة، والبصمة
        // بتتقارن، والساعة ما بترجعش. السبب بيتقال صريح لو مش مدفوع.
        val entitlement = LicenseStore.status(this)
        val status = when (entitlement) {
            is Entitlement.Paid -> "مفعّلة لحد " + Tokens.ltr(entitlement.expires) +
                " · فاضل " + entitlement.daysLeft + " يوم"
            is Entitlement.Free -> entitlement.reason
        }
        versionCard.addView(row("النسخة المدفوعة", status))
        if (!SecureStore.available(this)) {
            versionCard.addView(
                small(
                    "التخزين المحمي (Android Keystore) مش متاح على الجهاز ده — الترخيص والدور " +
                        "محفوظين بالشكل القديم. باقي البرنامج شغال عادي.",
                ),
            )
        }
        val codeField = Tokens.field(this).apply {
            hint = "كود التفعيل"
            textSize = 16f
            setText(LicenseStore.code(this@ProgramSettingsActivity))
        }
        versionCard.addView(codeField)
        val saveCode = Tokens.action(this, "تفعيل الكود")
        val codeResult = TextView(this).apply { textSize = 14f; setPadding(8, 8, 8, 8) }
        saveCode.setOnClickListener {
            val fp = StoreInfo.deviceFingerprint(this)
            // **بيوم الحساب**: ساعة رجعت لورا ما بتقبلش كود خلص تاريخه.
            when (val r = License.verify(codeField.text.toString(), fp, LicenseStore.billableToday(this))) {
                is License.Result.Ok -> {
                    // الترخيص بيتحفظ بالبصمة اللي اتوقّع عليها، مش ببصمة تتغيّر مع تحديث البرنامج
                    StoreInfo.saveLicense(this, r.license.code, r.license.expires, r.license.phone, r.license.device)
                    codeResult.text = "تم التفعيل لحد " + Tokens.ltr(r.license.expires) + "."
                    codeResult.setTextColor(Tokens.positive)
                    build()
                }
                is License.Result.Bad -> {
                    codeResult.text = r.reason
                    codeResult.setTextColor(Tokens.negative)
                }
            }
        }
        versionCard.addView(saveCode)
        versionCard.addView(codeResult)
        // **نقل التفعيل من البرنامج القديم**: الحزمة ومفتاح التوقيع اتغيّروا، فالكود القديم
        // محتاج شاشة تاخده مع البصمة القديمة وتحوّله لترخيص مربوط بالجهاز ده.
        val move = Tokens.action(this, "انقل تفعيلك من النسخة القديمة")
        move.setOnClickListener { startActivity(Intent(this, LicenseMoveActivity::class.java)) }
        versionCard.addView(move)
        // **البصمة بدوسة واحدة**: تنسخ للنص عشان يبعتها في رسالة واحدة ويجيب كود.
        val fp = StoreInfo.deviceFingerprint(this)
        val fpView = TextView(this).apply {
            text = "بصمة الجهاز: " + Tokens.ltr(fp) + "  ·  دوس تنسخ"
            textSize = 16f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            setTextColor(Tokens.textPrimary)
            setPadding(8, 12, 8, 12)
            setOnClickListener {
                val cm = getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                // **البصمة لوحدها** في الحافظة، من غير أي كلام: يتلصق ويتبعت زي ما هو
                cm.setPrimaryClip(android.content.ClipData.newPlainText("fingerprint", fp))
                text = "بصمة الجهاز: " + Tokens.ltr(fp) + "  ·  اتنسخت ✓"
                android.widget.Toast.makeText(this@ProgramSettingsActivity, "البصمة اتنسخت", android.widget.Toast.LENGTH_SHORT).show()
            }
        }
        versionCard.addView(fpView)

        // **اطلب تفعيل بدوسة**: الرسالة جاهزة بالبصمة واسم المحل والرقم — من غير كتابة.
        val requestLine = TextView(this).apply { textSize = 14f; setPadding(8, 4, 8, 8) }
        // **`activations`**: طلبات التفعيل مفتاح لوحدها.
        val request = Tokens.action(this, "اطلب تفعيل").apply {
            if (!StoreInfo.can(this@ProgramSettingsActivity, "activations")) visibility = View.GONE
        }
        request.setOnClickListener {
            when (ActivationRequest.send(this, StoreInfo.name(this), StoreInfo.phone(this), fp)) {
                ActivationRequest.Outcome.WhatsApp -> {
                    requestLine.text = "فتحنا واتساب بالرسالة جاهزة — دوس إرسال."
                    requestLine.setTextColor(Tokens.positive)
                }
                ActivationRequest.Outcome.Share -> {
                    requestLine.text = "واتساب مش موجود على الجهاز — فتحنا قائمة المشاركة، ابعت الرسالة منها."
                    requestLine.setTextColor(Tokens.textSecondary)
                }
                ActivationRequest.Outcome.Nothing -> {
                    requestLine.text = "مفيش تطبيق على الجهاز يقدر يبعت الرسالة. انسخ البصمة وابعتلها بنفسك."
                    requestLine.setTextColor(Tokens.negative)
                }
            }
        }
        versionCard.addView(request)
        versionCard.addView(requestLine)
        versionCard.addView(
            small(
                "ده تطبيق جديد بحزمة ومفتاح توقيع جداد، فكود البرنامج القديم ما بيشتغلش هنا لوحده — " +
                    "دوس «انقل تفعيلك من النسخة القديمة» واكتب الكود مع بصمة الجهاز القديمة. " +
                    "ولو معندكش كود قديم، ابعت البصمة اللي فوق وهيوصلك كود للجهاز ده."
            )
        )
        versionCard.addView(
            small(
                "الكود بيتحقق منه بمفتاح صاحب البرنامج جوه التطبيق (توقيع Ed25519)، ومربوط برقم موبايلك " +
                    "وبصمة الجهاز ده، وصالح لحد تاريخه. التحديث ما بيشيلش تفعيل موجود."
            )
        )

        // **كلّم المطور** (قرار مينا، ١ يناير ٢٠٢٧): واتساب على رقم الدعم برسالة فيها اسم
        // البرنامج وإصداره — الشكوى توصل ومعاها النسخة، مش سؤال ورد.
        versionCard.addView(
            Tokens.action(this, "كلّم المطور على واتساب").apply {
                setOnClickListener {
                    if (!DeveloperContact.open(this@ProgramSettingsActivity)) {
                        Tokens.dialog(this@ProgramSettingsActivity)
                            .setMessage("مفيش تطبيق يقدر يفتح واتساب على الجهاز ده.")
                            .setPositiveButton("تمام", null)
                            .show()
                    }
                }
            }
        )

        col.addView(versionCard)



        setContentView(scroll)
    }

    /** بلاطة قسم: خلفية كريمي وحافة حادة — كل قسم في الشاشة جوّاها. */
    private fun card(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        layoutDirection = View.LAYOUT_DIRECTION_RTL
        background = Tokens.plate(this@ProgramSettingsActivity, Tokens.cream1, Tokens.border)
        setPadding(20, 12, 20, 22)
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply { setMargins(0, 10, 0, 6) }
    }

    private fun title(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 19f
        setTypeface(typeface, android.graphics.Typeface.BOLD)
        setPadding(0, 18, 0, 8)
    }

    private fun row(label: String, value: String): TextView = TextView(this).apply {
        text = "$label:  $value"
        textSize = 16f
        setTextColor(Tokens.textPrimary)
        setPadding(0, 5, 0, 5)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 13f
        setTextColor(Tokens.textMuted)
        setPadding(0, 8, 0, 4)
    }

    /**
     * **اختيار العملة من القايمة** (٢ يناير ٢٠٢٧): ١٨ عملة، والاختصار هو اللي بيتحفظ.
     *
     * الاختيار بيتحفظ على طول (مفيش زرار حفظ)، والتحذير اللي فوق القايمة هو اللي بيقول إن ده رمز
     * مش تحويل — مفيش أرقام قديمة بتتغيّر.
     */
    private fun pickCurrency() {
        val labels = Currencies.ALL.map { it.label }.toTypedArray()
        val currentCode = Currencies.storedCode(db.currencySymbol())
        val checked = Currencies.ALL.indexOfFirst { it.code == currentCode }
        Tokens.dialog(this)
            .setTitle("العملة")
            .setSingleChoiceItems(labels, checked) { dialog, which ->
                val pick = Currencies.ALL[which]
                db.setCurrencySymbol(pick.code)
                StoreInfo.setCurrency(this, pick.code)
                Currency.set(pick.code)
                dialog.dismiss()
                android.widget.Toast.makeText(this, "العملة: " + pick.label, android.widget.Toast.LENGTH_SHORT).show()
                build()
            }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
}
