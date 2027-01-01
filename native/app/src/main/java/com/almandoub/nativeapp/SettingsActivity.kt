package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.almandoub.nativeapp.printing.PrintingSettingsActivity

/**
 * الإعدادات: الدور (مالك/مدير/مشرف/مندوب) والنسخة المدفوعة.
 *
 * الصلاحيات محليّة في النسخة الـnative: ملف النسخة الاحتياطية **مش فيه** جداول الصلاحيات
 * (`_meta.unavailable` فيها role_permissions وuser_permissions)، فمفيش بيانات حقيقية تتسترجع.
 * الدور هنا بيمنع الشاشات الحسّاسة للمندوب، ولما يبقى فيه سيرفر للشركات هييجي منه.
 */
class SettingsActivity : ChildActivity() {

    private lateinit var db: BackupStore

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **البوابة** (١ يناير ٢٠٢٧): الإعدادات بتغيّر نسبة الضريبة والعملة وملاحظة الفاتورة،
        // والصلاحية `settings` مقفولة على المندوب والمشرف — والشاشة كانت بتفتح لأي دور.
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
            // مساحة تحت عشان آخر سطر ما يبقاش لازق في الحرف
            setPadding(24, 24, 24, 96)
        }
        val scroll = ScrollView(this); scroll.addView(col)

        val roleCard = card()
        roleCard.addView(title("الدور"))
        // **الدور هنا للقراءة بس**: تغييره من الإعدادات كان بيخلي أي مندوب يدوس «مالك» ويشوف
        // أرباح صاحب الحساب. التغيير بقى من «الفريق والأدوار» برقم سري، والمالك بس.
        val current = StoreInfo.roleOf(this)
        roleCard.addView(row("دورك", current.label))
        roleCard.addView(
            small(
                "تغيير الدور من «الفريق والأدوار» — لصاحب الحساب بس وبرقم سري. " +
                    "المندوب بيشوف فواتيره ومخزونه، والأرباح والأرصدة والإدارة لصاحب الحساب.",
            ),
        )
        val diag = Tokens.action(this, "التشخيص (الذاكرة والسرعة)")
        diag.setOnClickListener { startActivity(android.content.Intent(this, DiagnosticsActivity::class.java)) }
        roleCard.addView(diag)
        val messages = Tokens.action(this, "رسائل واتساب مجدولة")
        messages.setOnClickListener { startActivity(android.content.Intent(this, MessagesActivity::class.java)) }
        roleCard.addView(messages)
        val printing = Tokens.action(this, "طباعة الإيصالات")
        printing.setOnClickListener { startActivity(android.content.Intent(this, PrintingSettingsActivity::class.java)) }
        roleCard.addView(printing)
        val labels = Tokens.action(this, "طباعة ليبل")
        labels.setOnClickListener { startActivity(android.content.Intent(this, LabelActivity::class.java)) }
        roleCard.addView(labels)
        val prices = Tokens.action(this, "قوايم الأسعار")
        prices.setOnClickListener { startActivity(android.content.Intent(this, PriceListsActivity::class.java)) }
        roleCard.addView(prices)
        val template = Tokens.action(this, "قالب الفاتورة (الترتيب واللوجو والخط)")
        template.setOnClickListener { startActivity(android.content.Intent(this, TemplateActivity::class.java)) }
        roleCard.addView(template)
        val team = Tokens.action(this, "الفريق والأدوار")
        team.setOnClickListener { startActivity(android.content.Intent(this, TeamActivity::class.java)) }
        roleCard.addView(team)
        roleCard.addView(small("الدور بيحدد الشاشات اللي تظهر. المالك والمدير بيشوفوا كل حاجة؛ المندوب بيشوف الفواتير والمخزون بس."))

        col.addView(roleCard)

        // **منع تصوير الشاشة**: مفتاح **مستقل**، **مقفول افتراضيًا**. مينا بيشتغل بالسكرين شوت
        // (صورة الفاتورة تتبعت واتساب)، فالقفل ما بيتفعّلش غير لما هو يشغّله من هنا بنفسه.
        // مفيش أي ربط بالرقم السري ولا بالدور ولا بقفل الشاشة — مفتاح لوحده. (قراره، ١ يناير ٢٠٢٧.)
        val screenCard = card()
        screenCard.addView(title("منع تصوير الشاشة"))
        val screenSwitch = android.widget.Switch(this).apply {
            isChecked = ScreenGuard.enabled(this@SettingsActivity)
            text = "امنع السكرين شوت"
            textSize = 16f
            setTextColor(Tokens.textPrimary)
            setPadding(0, 10, 0, 10)
            // المستمع بيتحط **بعد** ما الحالة تتقرا، عشان ما يتسجلش تشغيل من نفسه وقت فتح الشاشة.
            setOnCheckedChangeListener { _, on ->
                ScreenGuard.setEnabled(this@SettingsActivity, on)
                // الشاشة اللي قدامه تتغير في نفس اللحظة، مش بعد ما يخرج ويرجع.
                ScreenGuard.secure(this@SettingsActivity)
                android.widget.Toast.makeText(
                    this@SettingsActivity,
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

        // **رمز العملة**: من هنا بيتغيّر، ومنه بيظهر على كل رقم مالي في البرنامج
        // (شاشات وتقارير ومطبوعات ومشاركة) — من غير ما حد يلمس أي رقم محفوظ.
        val currencyCard = card()
        currencyCard.addView(title("العملة"))
        val currencyField = Tokens.field(this).apply {
            hint = Currency.DEFAULT
            textSize = 16f
            setText(db.currencySymbol() ?: Currency.DEFAULT)
        }
        currencyCard.addView(currencyField)
        val saveCurrency = Tokens.action(this, "احفظ رمز العملة", primary = true)
        saveCurrency.setOnClickListener {
            val symbol = currencyField.text.toString().trim().ifEmpty { Currency.DEFAULT }
            db.setCurrencySymbol(symbol)
            StoreInfo.setCurrency(this, symbol)
            Currency.set(symbol)
            android.widget.Toast.makeText(this, "رمز العملة: $symbol", android.widget.Toast.LENGTH_SHORT).show()
            build()
        }
        currencyCard.addView(saveCurrency)
        currencyCard.addView(
            small(
                "الرمز بيظهر على كل رقم مالي في الشاشات والتقارير والمطبوعات والمشاركة. " +
                    "الافتراضي «${Currency.DEFAULT}»، ولو سيبته فاضي بيرجع للافتراضي."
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
                android.widget.Toast.makeText(this@SettingsActivity, "اتحفظت الملاحظة", android.widget.Toast.LENGTH_SHORT).show()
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
            setText(LicenseStore.code(this@SettingsActivity))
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
                android.widget.Toast.makeText(this@SettingsActivity, "البصمة اتنسخت", android.widget.Toast.LENGTH_SHORT).show()
            }
        }
        versionCard.addView(fpView)

        // **اطلب تفعيل بدوسة**: الرسالة جاهزة بالبصمة واسم المحل والرقم — من غير كتابة.
        val requestLine = TextView(this).apply { textSize = 14f; setPadding(8, 4, 8, 8) }
        val request = Tokens.action(this, "اطلب تفعيل")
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
                    if (!DeveloperContact.open(this@SettingsActivity)) {
                        Tokens.dialog(this@SettingsActivity)
                            .setMessage("مفيش تطبيق يقدر يفتح واتساب على الجهاز ده.")
                            .setPositiveButton("تمام", null)
                            .show()
                    }
                }
            }
        )

        col.addView(versionCard)

        // **التحديثات**: النسخة اللي على الجهاز + التحقق والتنزيل والتثبيت من جوه البرنامج.
        col.addView(UpdatePanel.card(this))

        val dataCard = card()
        dataCard.addView(title("البيانات"))
        dataCard.addView(row("فواتير", db.countInvoices().toString()))
        dataCard.addView(row("أصناف", db.countItems().toString()))
        dataCard.addView(row("عملاء", db.countParties("customer").toString()))
        dataCard.addView(row("موردين", db.countParties("supplier").toString()))
        dataCard.addView(small(db.importCheckLine() ?: "لسه ما استوردتش نسخة"))
        dataCard.addView(small("حجم القاعدة: ${String.format(java.util.Locale.US, "%.1f", db.dbBytes() / 1024.0 / 1024.0)} ميجا"))

        col.addView(dataCard)

        // **«الخصوصية والإعلانات»** (قرار مينا، ١ يناير ٢٠٢٧): صف صغير بيفتح النص المعتمد اللي
        // بيقول للمستخدم إن فيه إعلانات AdMob وإيه اللي جوجل بياخده. النص نفسه في
        // [Ads.PRIVACY_LINE] — نسخة واحدة، ولما شاشة «عن البرنامج» تنزل النص بيتنقل جواها
        // والصف ده بيتشال.
        val privacyCard = card()
        privacyCard.addView(title("الخصوصية والإعلانات"))
        privacyCard.addView(
            Tokens.action(this, "اعرف إيه اللي بيتعرض").apply {
                setOnClickListener {
                    Tokens.dialog(this@SettingsActivity)
                        .setTitle("الخصوصية والإعلانات")
                        .setMessage(Ads.PRIVACY_LINE)
                        .setPositiveButton("تمام", null)
                        .show()
                }
            },
        )
        privacyCard.addView(small("الإعلانات بتموّل النسخة المجانية. التفعيل بيشيل إعلان التخطي، والبانر بيفضل."))
        col.addView(privacyCard)

        // **«عن البرنامج»**: الإصدار · الدعم على واتساب · سياسة الخصوصية + لينك الصفحة على النت.
        val aboutCard = card()
        aboutCard.addView(title("عن البرنامج"))
        aboutCard.addView(
            Tokens.action(this, "عن البرنامج والدعم وسياسة الخصوصية").apply {
                setOnClickListener { startActivity(Intent(this@SettingsActivity, AboutActivity::class.java)) }
            }
        )
        aboutCard.addView(small("الإصدار اللي على الجهاز · رقم الدعم على واتساب · سياسة الخصوصية ولينك الصفحة."))
        col.addView(aboutCard)

        setContentView(scroll)
    }

    /** بلاطة قسم: خلفية كريمي وحافة حادة — كل قسم في الشاشة جوّاها. */
    private fun card(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        layoutDirection = View.LAYOUT_DIRECTION_RTL
        background = Tokens.plate(this@SettingsActivity, Tokens.cream1, Tokens.border)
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
}
